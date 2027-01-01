package services

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func testChatPhotoKey(owner uuid.UUID) string {
	return ChatPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg"
}

func TestChatPhotosOnlyAcceptTheSendersOwnUploads(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	orders := NewOrderService(nil, auth)
	signUp := func(email string) *db.User {
		u, err := auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: email})
		if err != nil {
			t.Fatal(err)
		}
		return u
	}
	buyer, seller := signUp("chat-photo-buyer@example.com"), signUp("chat-photo-seller@example.com")
	orderID := uuid.New()
	orders.OrdersByID[orderID] = &db.Order{ID: orderID, BuyerID: buyer.ID, EscrowState: db.EscrowStateFundsHeld}
	orders.OrdersBySeller[seller.ID] = []uuid.UUID{orderID}
	room := orderID.String()

	own := testChatPhotoKey(buyer.ID)
	cases := []struct {
		name    string
		in      SendOrderMessageInput
		wantErr error
	}{
		{"outside link", SendOrderMessageInput{AttachmentURL: "https://evil.example/pixel.gif"}, ErrChatAttachmentURL},
		{"link next to a key", SendOrderMessageInput{AttachmentKey: own, AttachmentURL: "https://evil.example/a.jpg"}, ErrChatAttachmentURL},
		{"someone else's photo", SendOrderMessageInput{AttachmentKey: testChatPhotoKey(seller.ID)}, ErrChatAttachmentKey},
		{"shipping proof key", SendOrderMessageInput{AttachmentKey: testProofKey(buyer.ID)}, ErrChatAttachmentKey},
		{"path tricks", SendOrderMessageInput{AttachmentKey: ChatPhotoFolder + "/" + buyer.ID.String() + "/../x.jpg"}, ErrChatAttachmentKey},
		{"not a jpeg", SendOrderMessageInput{AttachmentKey: ChatPhotoFolder + "/" + buyer.ID.String() + "/" + uuid.NewString() + ".svg"}, ErrChatAttachmentKey},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := orders.AddOrderMessage(ctx, room, buyer.ID, tc.in); !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
		})
	}

	// Anonymous preview chat can't send photos at all.
	if _, err := orders.AddOrderMessage(ctx, "ORD-90210", uuid.Nil, SendOrderMessageInput{AttachmentKey: own}); !errors.Is(err, ErrChatAttachmentKey) {
		t.Fatalf("anonymous photo = %v, want ErrChatAttachmentKey", err)
	}
	if _, err := orders.AddOrderMessage(ctx, room, buyer.ID, SendOrderMessageInput{AttachmentKey: own, AttachmentCaption: strings.Repeat("a", MaxChatCaptionLength+1)}); err == nil {
		t.Fatal("an over-long caption was accepted")
	}

	msg, err := orders.AddOrderMessage(ctx, room, buyer.ID, SendOrderMessageInput{
		AttachmentKey: own, AttachmentCaption: "Box seal, call me on 08031234567 or see www.example.com",
	})
	if err != nil {
		t.Fatalf("own photo: %v", err)
	}
	if msg.AttachmentKey != own || msg.AttachmentURL != "" {
		t.Fatalf("stored key %q url %q, want the key and no URL", msg.AttachmentKey, msg.AttachmentURL)
	}
	if strings.Contains(msg.AttachmentCaption, "08031234567") || strings.Contains(msg.AttachmentCaption, "www.example.com") {
		t.Fatalf("caption %q still has contact details", msg.AttachmentCaption)
	}
}

func TestChatPhotoKeyShapes(t *testing.T) {
	owner := uuid.New()
	if !IsChatPhotoKey(testChatPhotoKey(owner)) || !ValidChatPhotoKey(testChatPhotoKey(owner), owner) {
		t.Fatal("a chat photo key was refused")
	}
	for _, key := range []string{"", "chat_photo", "chat_photo/x/y.jpg", testProofKey(owner), "https://cdn.example/chat_photo/" + owner.String() + "/" + uuid.NewString() + ".jpg"} {
		if IsChatPhotoKey(key) {
			t.Errorf("IsChatPhotoKey(%q) = true", key)
		}
	}
}
