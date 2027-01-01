package services

import "time"

// chatClock is a chat message's time in Lagos ("5:49 PM WAT"), for apps that
// show the server's text instead of formatting createdAt.
func chatClock(t time.Time) string {
	return t.In(lagos).Format("3:04 PM") + " WAT"
}
