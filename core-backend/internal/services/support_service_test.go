package services

import (
	"context"
	"errors"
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

	messages, ticket, err := service.GetMessages(ctx, testSupportSession, "")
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
		if _, _, err := service.GetMessages(ctx, id, ""); err == nil {
			t.Fatalf("GetMessages accepted session id %q", id)
		}
	}
}

func TestReadingAConversationStoresNothing(t *testing.T) {
	service := NewSupportService()
	messages, ticket, err := service.GetMessages(context.Background(), testSupportSession, "")
	if err != nil || ticket != nil || len(messages) != 1 || messages[0].Sender != "agent" {
		t.Fatalf("new conversation = %+v, %+v, %v; want only the welcome message", messages, ticket, err)
	}
	if len(service.messagesBySession) != 0 || len(service.ticketsByNumber) != 0 {
		t.Fatal("reading a conversation must not store anything")
	}
}

func TestSignedInConversationIsOnlyForThatAccount(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: testSupportSession, Text: "Help", SignedIn: true,
		UserID: "user-1", UserEmail: "ada@example.com", UserName: "Ada Obi",
	}); err != nil {
		t.Fatal(err)
	}
	// A guest, or another account on the same device, can neither write to
	// nor read Ada's conversation.
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: testSupportSession, Text: "Send it to me instead", UserEmail: "eve@example.com", UserName: "Eve",
	}); err != ErrSupportConversationNotYours {
		t.Fatalf("guest write = %v", err)
	}
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: testSupportSession, Text: "Hi", SignedIn: true, UserID: "user-2",
	}); err != ErrSupportConversationNotYours {
		t.Fatalf("other account write = %v", err)
	}
	for _, viewer := range []string{"", "user-2"} {
		messages, ticket, err := service.GetMessages(ctx, testSupportSession, viewer)
		if err != nil || ticket != nil || len(messages) != 1 {
			t.Fatalf("viewer %q sees %d messages, ticket %+v, %v", viewer, len(messages), ticket, err)
		}
	}
	if _, err := service.EndConversation(ctx, testSupportSession, "user-2"); err != ErrSupportConversationNotYours {
		t.Fatalf("other account end = %v", err)
	}
	messages, ticket, err := service.GetMessages(ctx, testSupportSession, "user-1")
	if err != nil || ticket == nil || len(messages) != 3 || ticket.UserEmail != "ada@example.com" {
		t.Fatalf("owner sees %d messages, ticket %+v, %v", len(messages), ticket, err)
	}

	// A guest conversation is hidden once someone signs in.
	guest := "guest-session-000000000000001"
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: guest, Text: "Hello"}); err != nil {
		t.Fatal(err)
	}
	if _, ticket, _ := service.GetMessages(ctx, guest, "user-1"); ticket != nil {
		t.Fatal("a signed-in user saw a guest conversation")
	}
}

func TestCustomerEndsAndRatesAChat(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	created, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "Refund?"})
	if err != nil {
		t.Fatal(err)
	}
	number := created.Ticket.TicketNumber
	if _, err := service.RateConversation(ctx, testSupportSession, "", 5, ""); err != ErrSupportRatingNotAllowed {
		t.Fatalf("rating an open chat = %v", err)
	}
	ada := uuid.New()
	if _, _, err := service.ReplyAsStaff(ctx, number, ada, "Ada Obi", "Sent today."); err != nil {
		t.Fatal(err)
	}

	ended, err := service.EndConversation(ctx, testSupportSession, "")
	if err != nil || ended.Status != SupportStatusClosed || ended.ClosedBy != "customer" {
		t.Fatalf("end = %+v, %v", ended, err)
	}
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "One more thing"}); err != ErrSupportConversationClosed {
		t.Fatalf("message after the end = %v", err)
	}
	for _, bad := range []int{0, 6} {
		if _, err := service.RateConversation(ctx, testSupportSession, "", bad, ""); err != ErrInvalidSupportRating {
			t.Fatalf("rating %d = %v", bad, err)
		}
	}
	rated, err := service.RateConversation(ctx, testSupportSession, "", 4, "  Quick and clear  ")
	if err != nil || rated.Rating != 4 || rated.RatingComment != "Quick and clear" {
		t.Fatalf("rate = %+v, %v", rated, err)
	}
	if rated.RatedStaffID != "" || rated.AssignedTo != "" || rated.AssignedName != "" {
		t.Fatalf("customer copy shows staff details: %+v", rated)
	}

	staffTicket, _, _ := service.GetTicketThread(ctx, number)
	if staffTicket.RatedStaffID != ada.String() || staffTicket.RatedStaffName != "Ada Obi" {
		t.Fatalf("rating credited to %q %q", staffTicket.RatedStaffID, staffTicket.RatedStaffName)
	}
	summary := service.RatingsSummary(ctx, "")
	if len(summary) != 1 || summary[0].StaffID != ada.String() || summary[0].Count != 1 || summary[0].Average != 4 ||
		summary[0].Recent[0].Comment != "Quick and clear" {
		t.Fatalf("summary = %+v", summary)
	}
	if mine := service.RatingsSummary(ctx, uuid.New().String()); len(mine) != 0 {
		t.Fatalf("another agent sees %+v", mine)
	}

	// A new chat on the same device is a new ticket.
	fresh, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: "fresh-session-0000000000000001", Text: "Hi again"})
	if err != nil || fresh.Ticket.TicketNumber == number {
		t.Fatalf("new chat = %+v, %v", fresh, err)
	}
}

func TestOnlyTheAssignedAgentReplies(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	created, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "Help"})
	if err != nil {
		t.Fatal(err)
	}
	number := created.Ticket.TicketNumber
	ada, bola := uuid.New(), uuid.New()

	// The first reply assigns the ticket.
	ticket, _, err := service.ReplyAsStaff(ctx, number, ada, "Ada Obi", "Hi, I'm on it.")
	if err != nil || ticket.AssignedTo != ada.String() || ticket.AssignedName != "Ada Obi" {
		t.Fatalf("first reply = %+v, %v", ticket, err)
	}
	if _, _, err := service.ReplyAsStaff(ctx, number, bola, "Bola Ade", "Me too"); err != ErrSupportAssignedElsewhere {
		t.Fatalf("second agent reply = %v", err)
	}
	if _, err := service.AssignTicket(ctx, number, SupportAssignRelease, bola, "Bola Ade"); err != ErrSupportAssignedElsewhere {
		t.Fatalf("release someone else's ticket = %v", err)
	}

	// Bola takes it over; now only Bola can reply.
	taken, err := service.AssignTicket(ctx, number, SupportAssignClaim, bola, "Bola Ade")
	if err != nil || taken.AssignedTo != bola.String() {
		t.Fatalf("take over = %+v, %v", taken, err)
	}
	if last := taken.Activity[len(taken.Activity)-1]; last.Action != "took over from Ada Obi" || last.StaffID != bola.String() {
		t.Fatalf("take-over event = %+v", last)
	}
	if _, _, err := service.ReplyAsStaff(ctx, number, ada, "Ada Obi", "Still here"); err != ErrSupportAssignedElsewhere {
		t.Fatalf("previous agent reply = %v", err)
	}
	if _, _, err := service.ReplyAsStaff(ctx, number, bola, "Bola Ade", "I've got this."); err != nil {
		t.Fatal(err)
	}

	released, err := service.AssignTicket(ctx, number, SupportAssignRelease, bola, "Bola Ade")
	if err != nil || released.AssignedTo != "" {
		t.Fatalf("release = %+v, %v", released, err)
	}
	if _, err := service.AssignTicket(ctx, number, "steal", ada, "Ada"); err == nil {
		t.Fatal("unknown action accepted")
	}

	// Closed tickets take no replies until reopened.
	if _, err := service.SetTicketClosed(ctx, number, true, ada, "Ada Obi"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := service.ReplyAsStaff(ctx, number, ada, "Ada Obi", "Hello?"); err != ErrSupportConversationClosed {
		t.Fatalf("reply to a closed ticket = %v", err)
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
	messages, _, _ := service.GetMessages(ctx, testSupportSession, "")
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
	if _, err := service.SendMessage(ctx, SendSupportMessageInput{SessionID: testSupportSession, Text: "It hasn't arrived"}); err != ErrSupportConversationClosed {
		t.Fatalf("a closed chat should take no more customer messages: %v", err)
	}

	if _, _, err := service.ReplyAsStaff(ctx, "SUP-1", staffID, "Ada", "Hi"); err != ErrSupportTicketNotFound {
		t.Fatalf("reply to a missing ticket = %v", err)
	}
	_, thread, err := service.GetTicketThread(ctx, number)
	if err != nil || len(thread) != 3 {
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
	if strings.Join(got, ",") != "Ada Obi:assigned to themselves by replying,Ada Obi:replied,Ada Obi:closed,Bola Ade:reopened" || reopened.Activity[3].StaffID != bola.String() {
		t.Fatalf("activity = %v", reopened.Activity)
	}
	thread, _, err := service.GetTicketThread(ctx, number)
	if err != nil || len(thread.Activity) != 4 {
		t.Fatalf("staff thread activity = %v, %v", thread, err)
	}

	// Customers never see who on the team did what.
	_, customerTicket, err := service.GetMessages(ctx, session, "")
	if err != nil || customerTicket == nil || len(customerTicket.Activity) != 0 || customerTicket.AssignedTo != "" {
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

func TestStaffCannotHandleTheirOwnTicket(t *testing.T) {
	service := NewSupportService()
	ctx := context.Background()
	ada, bola := uuid.New(), uuid.New()

	// Ada is staff, but here she is the signed-in customer.
	created, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: testSupportSession, Text: "My own question",
		SignedIn: true, UserID: ada.String(), UserName: "Ada Obi",
	})
	if err != nil {
		t.Fatal(err)
	}
	number := created.Ticket.TicketNumber

	if _, _, err := service.ReplyAsStaff(ctx, number, ada, "Ada Obi", "I'll answer myself"); !errors.Is(err, ErrSelfReview) || err != ErrOwnTicket {
		t.Fatalf("own reply = %v", err)
	}
	if _, err := service.SetTicketClosed(ctx, number, true, ada, "Ada Obi"); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("own close = %v", err)
	}
	for _, action := range []string{SupportAssignClaim, SupportAssignRelease} {
		if _, err := service.AssignTicket(ctx, number, action, ada, "Ada Obi"); !errors.Is(err, ErrSelfReview) {
			t.Fatalf("own %s = %v", action, err)
		}
	}
	_, thread, err := service.GetTicketThread(ctx, number)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range thread {
		if m.StaffUserID != "" {
			t.Fatalf("refused reply was stored: %+v", m)
		}
	}
	ticket, _, _ := service.GetTicketThread(ctx, number)
	if ticket.AssignedTo != "" || ticket.Status != SupportStatusOpen {
		t.Fatalf("ticket changed by refused actions: %+v", ticket)
	}

	// Another team member handles it normally.
	if _, _, err := service.ReplyAsStaff(ctx, number, bola, "Bola Ade", "Happy to help"); err != nil {
		t.Fatalf("other staff reply = %v", err)
	}
	if _, err := service.AssignTicket(ctx, number, SupportAssignClaim, bola, "Bola Ade"); err != nil {
		t.Fatalf("other staff claim = %v", err)
	}
	if _, err := service.SetTicketClosed(ctx, number, true, bola, "Bola Ade"); err != nil {
		t.Fatalf("other staff close = %v", err)
	}
	// The owner can not reopen it from the staff side either.
	if _, err := service.SetTicketClosed(ctx, number, false, ada, "Ada Obi"); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("own reopen = %v", err)
	}

	// A guest ticket is never "own", even if the staff member's id is typed in.
	guest, err := service.SendMessage(ctx, SendSupportMessageInput{
		SessionID: "guest-session-0000000000002", Text: "Hi", UserID: ada.String(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := service.ReplyAsStaff(ctx, guest.Ticket.TicketNumber, ada, "Ada Obi", "Hello"); err != nil {
		t.Fatalf("reply to a guest ticket = %v", err)
	}
}
