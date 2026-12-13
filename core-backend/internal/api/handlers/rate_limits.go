package handlers

import (
	"fmt"
	"math"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Rate limits for public and account-security endpoints.
//
// All limit state lives in memory in this one API instance. It resets when the
// API restarts and isn't shared between instances; that is acceptable for
// slowing down guessing and email flooding (Render runs one instance). Every
// map is bounded: old entries are dropped first, then the least recently
// used ones.

// ---------------------------------------------------------------------------
// Which address a request comes from, for limits.
//
// Render's proxy appends the address it received the connection from to
// X-Forwarded-For and keeps whatever the caller sent to the left of it. Only
// entries added by proxies we run behind can be trusted, so the limit key is
// counted from the right: TRUSTED_PROXY_HOPS (default 1, Render's proxy) says
// how many right-most entries were added by our own proxies, and the last of
// those is the client. With fewer entries than that (local runs, tests) the
// TCP peer (RemoteAddr) is used. TRUSTED_PROXY_HOPS=0 ignores the header.
//
// The website's /api/* rewrite on Vercel means website traffic reaches Render
// from Vercel's servers, so for it the trusted entry is a Vercel address that
// many visitors share. Vercel overwrites X-Forwarded-For with the visitor's
// address before forwarding, so the entry just left of the trusted one is the
// real visitor for website traffic, but a direct caller can write anything
// there. So per-address limits check two keys:
//   - fine: "<claimed visitor> via <trusted peer>", the normal per-address cap;
//   - shared: the trusted peer alone, at sharedPeerFactor times the cap.
// A spoofed header only moves a caller between fine buckets of its own real
// address, and the shared cap still bounds that address. Website visitors each
// get their own fine bucket; together they share Vercel's generous one.

// trustedProxyHopsDefault fits Render: one proxy entry on the right.
const trustedProxyHopsDefault = 1

// supportTicketsPerAddressPerHour caps new support tickets per address.
const supportTicketsPerAddressPerHour = 10

// sharedPeerFactor is how many full per-address budgets one trusted peer
// (e.g. one Vercel server) may use across all the visitors behind it.
const sharedPeerFactor = 20

// trustedProxyHops reads TRUSTED_PROXY_HOPS (0 to 5).
func trustedProxyHops() int {
	raw := strings.TrimSpace(os.Getenv("TRUSTED_PROXY_HOPS"))
	if raw == "" {
		return trustedProxyHopsDefault
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 || n > 5 {
		return trustedProxyHopsDefault
	}
	return n
}

// forwardedChain is every X-Forwarded-For entry, left to right, across all
// header lines.
func forwardedChain(r *http.Request) []string {
	var chain []string
	for _, line := range r.Header.Values("X-Forwarded-For") {
		for _, part := range strings.Split(line, ",") {
			chain = append(chain, strings.TrimSpace(part))
		}
	}
	return chain
}

// parseHopIP returns the address in one X-Forwarded-For entry ("" if it isn't
// an IP address). Ports and IPv6 brackets are allowed.
func parseHopIP(entry string) string {
	entry = strings.TrimSpace(entry)
	if host, _, err := net.SplitHostPort(entry); err == nil {
		entry = host
	}
	entry = strings.TrimSuffix(strings.TrimPrefix(entry, "["), "]")
	if ip := net.ParseIP(entry); ip != nil {
		return ip.String()
	}
	return ""
}

func remoteHost(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

// clientAddresses returns the trusted client address and, when there is one,
// the entry just left of it (claimed, only trustworthy behind Vercel).
func clientAddresses(r *http.Request) (trusted, claimed string) {
	hops := trustedProxyHops()
	chain := forwardedChain(r)
	if hops == 0 || len(chain) < hops {
		return remoteHost(r), ""
	}
	trusted = parseHopIP(chain[len(chain)-hops])
	if trusted == "" {
		// Our own proxy wrote something we can't read; don't trust any of it.
		return remoteHost(r), ""
	}
	if i := len(chain) - hops - 1; i >= 0 {
		claimed = parseHopIP(chain[i])
	}
	return trusted, claimed
}

// clientIPForLimits is the client address as our own proxies saw it, for
// rate limits. Unlike requestIP (audit evidence, first X-Forwarded-For
// entry) a caller can't choose it by sending a header.
func clientIPForLimits(r *http.Request) string {
	trusted, _ := clientAddresses(r)
	return trusted
}

// addressRules are the per-address limit rules for one action: the fine
// per-visitor key and the shared per-peer key (see above).
func addressRules(action string, r *http.Request, max int, window time.Duration) []limitRule {
	trusted, claimed := clientAddresses(r)
	shared := limitRule{key: action + "-peer:" + trusted, max: max * sharedPeerFactor, window: window}
	if claimed == "" || claimed == trusted {
		return []limitRule{{key: action + "-ip:" + trusted, max: max, window: window}, shared}
	}
	return []limitRule{{key: action + "-ip:" + claimed + "@" + trusted, max: max, window: window}, shared}
}

// ---------------------------------------------------------------------------
// Sliding-window limiter.

// limiterMaxKeys bounds each limiter's map.
const limiterMaxKeys = 20000

type limitRule struct {
	key    string
	max    int
	window time.Duration
}

type hitLog struct {
	times  []time.Time
	window time.Duration
}

// supportLimiter is an in-memory sliding-window limiter (in this instance
// only; it resets on restart). It is safe for concurrent use.
type supportLimiter struct {
	mu      sync.Mutex
	hits    map[string]*hitLog
	maxKeys int
	now     func() time.Time
}

func newSupportLimiter() *supportLimiter {
	return &supportLimiter{hits: make(map[string]*hitLog), maxKeys: limiterMaxKeys, now: time.Now}
}

// allow records a hit for key and reports whether it is within max per window.
func (l *supportLimiter) allow(key string, max int, window time.Duration) bool {
	ok, _ := l.take(limitRule{key: key, max: max, window: window})
	return ok
}

// take records one hit against every rule if all of them have room, and
// otherwise records nothing and says how long until all of them would.
func (l *supportLimiter) take(rules ...limitRule) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	for _, rule := range rules {
		if rule.max <= 0 {
			return false, rule.window
		}
	}
	var wait time.Duration
	for _, rule := range rules {
		entry := l.hits[rule.key]
		if entry == nil {
			continue
		}
		kept := entry.times[:0]
		for _, t := range entry.times {
			if now.Sub(t) < rule.window {
				kept = append(kept, t)
			}
		}
		entry.times = kept
		if len(kept) >= rule.max {
			// The oldest hit that has to expire before there is room.
			oldest := kept[len(kept)-rule.max]
			if w := oldest.Add(rule.window).Sub(now); w > wait {
				wait = w
			}
		}
	}
	if wait > 0 {
		return false, wait
	}
	for _, rule := range rules {
		entry := l.hits[rule.key]
		if entry == nil {
			entry = &hitLog{}
			l.hits[rule.key] = entry
		}
		if rule.window > entry.window {
			entry.window = rule.window
		}
		entry.times = append(entry.times, now)
	}
	l.evictLocked(now)
	return true, 0
}

// evictLocked keeps the map under maxKeys: expired entries go first, then the
// least recently hit ones (down to 90% so it doesn't run on every request).
func (l *supportLimiter) evictLocked(now time.Time) {
	if len(l.hits) <= l.maxKeys {
		return
	}
	for key, entry := range l.hits {
		if len(entry.times) == 0 || now.Sub(entry.times[len(entry.times)-1]) >= entry.window {
			delete(l.hits, key)
		}
	}
	if len(l.hits) <= l.maxKeys {
		return
	}
	type aged struct {
		key  string
		last time.Time
	}
	all := make([]aged, 0, len(l.hits))
	for key, entry := range l.hits {
		all = append(all, aged{key, entry.times[len(entry.times)-1]})
	}
	sort.Slice(all, func(i, j int) bool { return all[i].last.Before(all[j].last) })
	for _, a := range all[:len(all)-l.maxKeys*9/10] {
		delete(l.hits, a.key)
	}
}

func (l *supportLimiter) size() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.hits)
}

// ---------------------------------------------------------------------------
// Failed sign-ins per account.

const (
	// signInFreeFailures wrong passwords (or 2FA codes) are allowed before
	// each further try has to wait.
	signInFreeFailures = 5
	signInFirstWait    = time.Minute
	signInMaxWait      = 15 * time.Minute
	// signInQuiet: a run of failures is forgotten after this long without
	// one (counted from the end of the last wait).
	signInQuiet = 15 * time.Minute
	// signInAlertAt failures in one run emails the account owner, once.
	signInAlertAt = 10
	// signInAttemptsPerAddress tries per address per signInAddressWindow.
	signInAttemptsPerAddress = 30
	signInAddressWindow      = 15 * time.Minute
)

type accountFailures struct {
	count     int
	last      time.Time
	waitUntil time.Time
	alerted   bool
}

// signInGuard counts failed sign-ins per account (normalized email, known or
// not). After signInFreeFailures, every further try waits 1, 2, 4, 8 then 15
// minutes, so guessing slows to about one try per 15 minutes but the owner is
// never locked out for long. In memory only; resets on restart.
type signInGuard struct {
	mu       sync.Mutex
	accounts map[string]*accountFailures
	maxKeys  int
	now      func() time.Time
	// alertAt failures in one run alert the owner, once.
	alertAt int
}

func newSignInGuard() *signInGuard {
	return &signInGuard{accounts: make(map[string]*accountFailures), maxKeys: limiterMaxKeys, now: time.Now, alertAt: signInAlertAt}
}

// passwordChangeAlertAt wrong current passwords in one run, when changing the
// password in Settings, email the owner. Lower than for sign-in: whoever is
// guessing already holds a session on the account.
const passwordChangeAlertAt = 3

// newPasswordChangeGuard counts wrong current passwords per user when changing
// the password, with the same waits as sign-in.
func newPasswordChangeGuard() *signInGuard {
	g := newSignInGuard()
	g.alertAt = passwordChangeAlertAt
	return g
}

func normalizeAccount(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

// stale reports whether a run of failures has been forgotten.
func (s *accountFailures) stale(now time.Time) bool {
	end := s.last
	if s.waitUntil.After(end) {
		end = s.waitUntil
	}
	return now.Sub(end) >= signInQuiet
}

// signInWait is the wait after count failures (0 while free).
func signInWait(count int) time.Duration {
	if count < signInFreeFailures {
		return 0
	}
	shift := count - signInFreeFailures
	if shift > 4 {
		return signInMaxWait
	}
	wait := signInFirstWait << shift
	if wait > signInMaxWait {
		return signInMaxWait
	}
	return wait
}

// wait says how long the account must wait before the next try (0: go on).
func (g *signInGuard) wait(account string) time.Duration {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	state := g.accounts[account]
	if state == nil {
		return 0
	}
	if state.stale(now) {
		delete(g.accounts, account)
		return 0
	}
	if now.Before(state.waitUntil) {
		return state.waitUntil.Sub(now)
	}
	return 0
}

// fail records a wrong password or code. alert is true exactly once per run,
// when it reaches the guard's alertAt failures.
func (g *signInGuard) fail(account string) (alert bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	state := g.accounts[account]
	if state == nil || state.stale(now) {
		state = &accountFailures{}
		g.accounts[account] = state
	}
	state.count++
	state.last = now
	if w := signInWait(state.count); w > 0 {
		state.waitUntil = now.Add(w)
	}
	if state.count >= g.alertAt && !state.alerted {
		state.alerted = true
		alert = true
	}
	g.evictLocked(now)
	return alert
}

// clear forgets an account's failures (after a complete sign-in or a reset).
func (g *signInGuard) clear(account string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.accounts, account)
}

func (g *signInGuard) evictLocked(now time.Time) {
	if len(g.accounts) <= g.maxKeys {
		return
	}
	for key, state := range g.accounts {
		if state.stale(now) {
			delete(g.accounts, key)
		}
	}
	if len(g.accounts) <= g.maxKeys {
		return
	}
	type aged struct {
		key  string
		last time.Time
	}
	all := make([]aged, 0, len(g.accounts))
	for key, state := range g.accounts {
		all = append(all, aged{key, state.last})
	}
	sort.Slice(all, func(i, j int) bool { return all[i].last.Before(all[j].last) })
	for _, a := range all[:len(all)-g.maxKeys*9/10] {
		delete(g.accounts, a.key)
	}
}

func (g *signInGuard) size() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.accounts)
}

// ---------------------------------------------------------------------------
// Responses.

// waitMinutes rounds a wait up to whole minutes (at least 1).
func waitMinutes(wait time.Duration) int {
	m := int(math.Ceil(wait.Minutes()))
	if m < 1 {
		m = 1
	}
	return m
}

// tooManyAttemptsMessage is the one message every limited endpoint returns,
// so it says nothing about whether an account exists.
func tooManyAttemptsMessage(wait time.Duration) string {
	m := waitMinutes(wait)
	if m == 1 {
		return "Too many attempts. Try again in 1 minute."
	}
	return fmt.Sprintf("Too many attempts. Try again in %d minutes.", m)
}

// writeTooManyAttempts answers 429 with Retry-After (whole seconds).
func writeTooManyAttempts(w http.ResponseWriter, wait time.Duration) {
	seconds := int(math.Ceil(wait.Seconds()))
	if seconds < 1 {
		seconds = 1
	}
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	JSONError(w, http.StatusTooManyRequests, tooManyAttemptsMessage(wait))
}
