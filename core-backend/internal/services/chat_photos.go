package services

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
)

// ChatPhotoFolder is the private-storage folder for photos sent in a trade
// chat. Only the order's buyer, seller and staff get short-lived links.
const ChatPhotoFolder = "chat_photo"

// MaxChatCaptionLength caps a chat photo's caption.
const MaxChatCaptionLength = 140

// ValidChatPhotoKey reports whether key is a chat photo uploaded by owner:
// "chat_photo/<owner>/<uuid>.jpg". Checking the owner stops anyone sending
// a photo someone else uploaded.
func ValidChatPhotoKey(key string, owner uuid.UUID) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != ChatPhotoFolder || parts[1] != owner.String() {
		return false
	}
	name, ok := strings.CutSuffix(parts[2], ".jpg")
	if !ok {
		return false
	}
	_, err := uuid.Parse(name)
	return err == nil
}

// IsChatPhotoKey reports whether key is any chat photo, whoever uploaded it.
// Used before presigning a download.
func IsChatPhotoKey(key string) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 {
		return false
	}
	owner, err := uuid.Parse(parts[1])
	return err == nil && ValidChatPhotoKey(key, owner)
}

// Errors for chat attachments.
var (
	ErrChatAttachmentURL = errors.New("send photos with attachmentKey from a chat_photo upload, not a link")
	ErrChatAttachmentKey = errors.New("the photo wasn't uploaded from your account; upload it again")
)

// checkChatAttachment validates a message's photo: a chat_photo key the
// sender uploaded. Outside links are refused, so a message can't load an
// image (or a tracking pixel) from another site. The caption goes through
// the same contact masking as message text.
func checkChatAttachment(in SendOrderMessageInput, sender uuid.UUID) (key, caption string, err error) {
	if strings.TrimSpace(in.AttachmentURL) != "" {
		return "", "", ErrChatAttachmentURL
	}
	key = strings.TrimSpace(in.AttachmentKey)
	if key == "" {
		return "", "", nil
	}
	if sender == uuid.Nil || !ValidChatPhotoKey(key, sender) {
		return "", "", ErrChatAttachmentKey
	}
	caption = strings.TrimSpace(in.AttachmentCaption)
	if utf8.RuneCountInString(caption) > MaxChatCaptionLength {
		return "", "", fmt.Errorf("keep the photo caption under %d characters", MaxChatCaptionLength)
	}
	caption, _, _ = SanitizeTradeChatMessage(caption)
	return key, caption, nil
}
