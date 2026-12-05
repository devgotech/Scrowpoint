package services

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
)

const testSupportSession = "support-session-0000000000001"

func TestCreateTicketAndSendMessagePreserveSession(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()

	created, err := service.CreateTicket(ctx, CreateSupportTicketInput{
		SessionID:      testSupportSession,
		UserEmail:      "buyer@example.com",
		UserName:       "Buyer",
		Category:       "  delivery ",
		InitialMessage: "  My order has not arrived. ",
	})
	if err != nil {
		t.Fatalf("CreateTicket returned error: %v", err)
	}
	if !created.NewTicket || created.Ticket == nil || created.UserMessage == nil || created.AgentReply == nil {
		t.Fatalf("CreateTicket response is incomplete: %+v", created)
	}
	if created.Ticket.Category != "delivery" || created.Ticket.Status != SupportStatusOpen {
		t.Errorf("ticket fields are incorrect: %+v", created.Ticket)
	}
	if created.UserMessage.Text != "My order has not arrived." || created.UserMessage.Sender != "user" {
		t.Errorf("initial user message is incorrect: %+v", created.UserMessage)
	}
	ack := created.AgentReply.Text
	if !strings.Contains(ack, created.Ticket.TicketNumber) || !strings.Contains(ack, "buyer@example.com") {
		t.Errorf("acknowledgement should give the ticket number and the reply email: %q", ack)
	}
	for _, claim := range []string{"Senior Escrow Officer", "under 3 minutes", "15 minutes"} {
		if strings.Contains(ack, claim) {
			t.Errorf("acknowledgement makes a promise nobody keeps: %q", ack)
		}
	}

	followup, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "  Can you check the tracking? "})
	if err != nil {
		t.Fatalf("SendMessage returned error: %v", err)
	}
	if followup.NewTicket || followup.Ticket.TicketNumber != created.Ticket.TicketNumber {
		t.Fatalf("follow-up did not reuse the ticket: %+v", followup.Ticket)
	}
	if followup.AgentReply != nil {
		t.Errorf("follow-ups must not get an automatic reply: %+v", followup.AgentReply)
	}

	messages, ticket, err := service.GetMessages(ctx, testSupportSession)
	if err != nil {
		t.Fatal(err)
	}
	// welcome + first message + acknowledgement + follow-up
	if ticket == nil || len(messages) != 4 {
		t.Errorf("unexpected conversation: ticket=%+v messages=%d", ticket, len(messages))
	}
}

func TestSupportRejectsBadInput(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "   "}); err == nil {
		t.Fatal("accepted an empty message")
	}
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: strings.Repeat("a", maxSupportMessageLen+1)}); err == nil {
		t.Fatal("accepted a message over the length limit")
	}
	for _, id := range []string{"", "sp-sup-1733400000000", "has spaces in it but is long enough", strings.Repeat("a", 129)} {
		if _, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: id, Text: "Hi"}); err == nil {
			t.Fatalf("accepted session id %q", id)
		}
		if _, _, err := service.GetMessages(ctx, id); err == nil {
			t.Fatalf("GetMessages accepted session id %q", id)
		}
	}
}

func TestReadingAConversationStoresNothing(t *testing.T) {
	service := NewSupportService()
	messages, ticket, err := service.GetMessages(context.Background(), testSupportSession)
	if err != nil || ticket != nil || len(messages) != 1 || messages[0].Sender != "agent" {
		t.Fatalf("new conversation = %+v, %+v, %v; want only the welcome message", messages, ticket, err)
	}
	if len(service.messagesBySession) != 0 || len(service.ticketsByNumber) != 0 {
		t.Fatal("reading a conversation must not store anything")
	}
}

func TestGuestCannotOverwriteASignedInIdentity(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: testSupportSession, Text: "Help", SignedIn: true,
		UserID: "user-1", UserEmail: "ada@example.com", UserName: "Ada Obi",
	}); err != nil {
		t.Fatal(err)
	}
	res, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: testSupportSession, Text: "Send it to me instead", UserEmail: "eve@example.com", UserName: "Eve",
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Ticket.UserEmail != "ada@example.com" || res.Ticket.UserName != "Ada Obi" || !res.Ticket.SignedIn {
		t.Fatalf("guest changed a signed-in ticket's identity: %+v", res.Ticket)
	}
}

func TestStaffInboxReplyAndClose(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	created, err := service.CreateTicket(ctx, CreateSupportTicketInput{SessionID: testSupportSession, InitialMessage: "Where is my refund?"})
	if err != nil {
		t.Fatal(err)
	}
	number := created.Ticket.TicketNumber

	open := service.ListTickets(ctx, "")
	if len(open) != 1 || open[0].TicketNumber != number || open[0].MessageCount != 2 ||
		open[0].LastMessage != "Where is my refund?" || open[0].LastSender != "user" {
		t.Fatalf("open inbox = %+v", open)
	}

	staffID := uuid.New()
	ticket, reply, err := service.ReplyAsStaff(ctx, strings.ToLower(number), staffID, "Ada Obi", "We've found it; it's on its way.")
	if err != nil {
		t.Fatal(err)
	}
	if ticket.Status != SupportStatusAnswered || reply.SenderName != "Ada · "+SupportTeamName || reply.StaffUserID != staffID.String() {
		t.Fatalf("reply = %+v, ticket = %+v", reply, ticket)
	}
	if len(service.ListTickets(ctx, SupportStatusOpen)) != 0 || len(service.ListTickets(ctx, SupportStatusAnswered)) != 1 {
		t.Fatal("an answered ticket should leave the open inbox")
	}

	// The customer sees the reply, without the staff member's id.
	messages, _, _ := service.GetMessages(ctx, testSupportSession)
	last := messages[len(messages)-1]
	if last.Text != reply.Text || last.StaffUserID != "" {
		t.Fatalf("customer view of the reply = %+v", last)
	}

	if _, err := service.SetTicketClosed(ctx, number, true, uuid.New(), "Ada Obi"); err != nil {
		t.Fatal(err)
	}
	if len(service.ListTickets(ctx, SupportStatusClosed)) != 1 {
		t.Fatal("ticket was not closed")
	}
	again, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "It hasn't arrived"})
	if err != nil {
		t.Fatal(err)
	}
	if again.Ticket.TicketNumber != number || again.Ticket.Status != SupportStatusOpen {
		t.Fatalf("a customer message should reopen the ticket: %+v", again.Ticket)
	}

	if _, _, err := service.ReplyAsStaff(ctx, "SUP-1", staffID, "Ada", "Hi"); err != ErrSupportTicketNotFound {
		t.Fatalf("reply to a missing ticket = %v", err)
	}
	_, thread, err := service.GetTicketThread(ctx, number)
	if err != nil || len(thread) != 4 {
		t.Fatalf("staff thread = %d messages, %v", len(thread), err)
	}
}

func TestSupportTicketActivityIsRecordedForStaffOnly(t *testing.T) {
	ctx := context.Background()
	service := NewSupportService()
	session := "activity-session-00000000000001"
	created, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: session, Text: "My payout is late"})
	if err != nil {
		t.Fatal(err)
	}
	number := created.Ticket.TicketNumber
	ada, bola := uuid.New(), uuid.New()

	if _, _, err := service.ReplyAsStaff(ctx, number, ada, "Ada Obi", "Looking into it now."); err != nil {
		t.Fatal(err)
	}
	if _, err := service.SetTicketClosed(ctx, number, true, ada, "Ada Obi"); err != nil {
		t.Fatal(err)
	}
	reopened, err := service.SetTicketClosed(ctx, number, false, bola, "Bola Ade")
	if err != nil {
		t.Fatal(err)
	}

	got := make([]string, 0, len(reopened.Activity))
	for _, e := range reopened.Activity {
		got = append(got, e.StaffName+":"+e.Action)
	}
	if strings.Join(got, ",") != "Ada Obi:replied,Ada Obi:closed,Bola Ade:reopened" || reopened.Activity[2].StaffID != bola.String() {
		t.Fatalf("activity = %v", reopened.Activity)
	}
	thread, _, err := service.GetTicketThread(ctx, number)
	if err != nil || len(thread.Activity) != 3 {
		t.Fatalf("staff thread activity = %v, %v", thread, err)
	}

	// Customers never see who on the team did what.
	_, customerTicket, err := service.GetMessages(ctx, session)
	if err != nil || customerTicket == nil || len(customerTicket.Activity) != 0 {
		t.Fatalf("customer ticket = %+v, %v", customerTicket, err)
	}
	followUp, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: session, Text: "Thanks"})
	if err != nil || len(followUp.Ticket.Activity) != 0 {
		t.Fatalf("customer exchange ticket = %+v, %v", followUp.Ticket, err)
	}
	for _, summary := range service.ListTickets(ctx, "all") {
		if len(summary.Activity) != 0 {
			t.Fatalf("inbox list carries activity: %+v", summary)
		}
	}
}
