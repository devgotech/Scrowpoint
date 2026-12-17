package services

import (
	"errors"
	"strings"
	"unicode"
)

// ErrCommonPassword is returned when a new password is one people pick
// often, so attackers try it first (NIST SP 800-63B, 5.1.1.2).
var ErrCommonPassword = errors.New("That password is too common. Pick another.")

// commonPasswords are frequently used and breached passwords of 8 or more
// characters (shorter ones already fail the length rule), lower case.
var commonPasswords = toSet(`
password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword
12345678 123456789 1234567890 0123456789 87654321 987654321 11111111 00000000
12341234 11223344 12121212 123123123 1q2w3e4r 1q2w3e4r5t 1qaz2wsx zaq12wsx
qwertyui qwertyuiop qwerty123 qwerty12 asdfghjk asdfghjkl zxcvbnm1 1qazxsw2
abcdefgh abcd1234 abc12345 abc123456 a1b2c3d4 aa123456 iloveyou iloveyou1
sunshine princess football baseball basketball superman batman123 starwars
welcome1 welcome123 letmein1 trustno1 whatever dragon123 monkey123 michael1
jennifer charlie1 jordan23 computer internet changeme changeme1 default1
master12 freedom1 shadow12 passport mustang1 liverpool chelsea1 arsenal1
manchester naruto123 pokemon1 jesus123 blessing godisgood godislove
nigeria1 nigeria123 lagos123 abuja123 september december november
qwer1234 asdf1234 zxcv1234 q1w2e3r4 admin123 admin1234 administrator
loveyou1 lovely12 sweetheart 1234qwer 147258369 123qweasd 1234abcd
scrowpoint scrowpoint1 scrowpoint123 escrow123 gadgets1 iphone123 samsung1
`)

// commonBases are words that stay too easy to guess with digits or symbols
// added at the end ("password2026!", "qwerty123").
var commonBases = toSet(`
password passw0rd p@ssw0rd qwerty qwertyuiop asdf asdfgh zxcvbn abc abcd abcdef
letmein welcome admin administrator iloveyou monkey dragon football baseball
sunshine princess master shadow secret changeme default login test user guest
scrowpoint escrow nigeria lagos abuja jesus blessing
`)

func toSet(words string) map[string]struct{} {
	set := map[string]struct{}{}
	for _, w := range strings.Fields(words) {
		set[w] = struct{}{}
	}
	return set
}

// isCommonPassword reports whether a new password is too easy to guess: on
// the list, a listed base word with only digits or symbols after it, one
// repeated character, or a straight run like 12345678 or abcdefgh.
func isCommonPassword(password string) bool {
	p := strings.ToLower(strings.TrimSpace(password))
	if p == "" {
		return false
	}
	if _, ok := commonPasswords[p]; ok {
		return true
	}
	base := strings.TrimRightFunc(p, func(r rune) bool { return !unicode.IsLetter(r) })
	if _, ok := commonBases[base]; ok {
		return true
	}
	return isOneCharacter(p) || isStraightRun(p)
}

func isOneCharacter(p string) bool {
	r := []rune(p)
	for _, c := range r {
		if c != r[0] {
			return false
		}
	}
	return true
}

// isStraightRun is true for strictly ascending or descending characters
// (12345678, 98765432, abcdefgh).
func isStraightRun(p string) bool {
	r := []rune(p)
	if len(r) < 2 {
		return false
	}
	step := r[1] - r[0]
	if step != 1 && step != -1 {
		return false
	}
	for i := 2; i < len(r); i++ {
		if r[i]-r[i-1] != step {
			return false
		}
	}
	return true
}

// checkPasswordStrength refuses a common password. Callers check the
// length first, so a short password gets the length message.
func checkPasswordStrength(password string) error {
	if isCommonPassword(password) {
		return ErrCommonPassword
	}
	return nil
}
