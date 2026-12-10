package services

import (
	"context"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestCustomerConversationsListsOnlyTheViewersChats(t *testing.T) {
	ctx := context.Background()
	service := NewSupportService()
	session := func(name string) string { return "sp-sup-" + name + strings.Repeat("0", 24) }
	start := func(id, userID, text string) {
		t.Helper()
		in := CreateSupportTicketInput{SessionID: id, InitialMessage: text}
		if userID != "" {
			in.UserID, in.SignedIn = userID, true
		}
		if _, err := service.CreateTicket(ctx, in); err != nil {
			t.Fatal(err)
		}
	}
	start(session("ada-phone"), "ada", "Where is my refund?")
	start(session("ada-laptop"), "ada", "How do I ship?")
	start(session("bola"), "bola", "Bola's question")
	start(session("guest"), "", "Guest question")
	// Let the clock move on so ending the chat is strictly newer than every
	// chat opened above (a coarse clock can give equal timestamps).
	for opened := time.Now(); !time.Now().After(opened); {
		runtime.Gosched()
	}
	if _, err := service.EndConversation(ctx, session("ada-phone"), "ada"); err != nil {
		t.Fatal(err)
	}

	// Ada sees both her chats from any device, newest first, but not Bola's
	// even with its session id, nor a guest chat.
	got := service.CustomerConversations("ada", []string{session("bola"), session("guest")})
	if len(got) != 2 {
		t.Fatalf("Ada's chats = %+v, want 2", got)
	}
	if got[0].SessionID != session("ada-phone") || got[0].Status != SupportStatusClosed {
		t.Fatalf("newest chat = %+v, want the ended phone chat", got[0])
	}
	if got[1].LastMessage != "How do I ship?" || got[1].LastSender != "user" || got[1].Status == SupportStatusClosed {
		t.Fatalf("open chat = %+v", got[1])
	}

	// A guest only sees guest chats whose session ids the device kept.
	guest := service.CustomerConversations("", []string{session("guest"), session("bola"), "not a valid id"})
	if len(guest) != 1 || guest[0].SessionID != session("guest") {
		t.Fatalf("guest chats = %+v, want only the guest chat", guest)
	}
	if none := service.CustomerConversations("", nil); len(none) != 0 {
		t.Fatalf("guest with no ids = %+v", none)
	}
}
