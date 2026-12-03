package identity

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"
)

type fakeRunTokenStore struct {
	Store
	hash   []byte
	userID string
	scope  RunScope
}

func (f fakeRunTokenStore) AuthenticateRunExecutionToken(_ context.Context, hash []byte) (string, RunScope, error) {
	if bytes.Equal(hash, f.hash) {
		return f.userID, f.scope, nil
	}
	return "", RunScope{}, ErrTokenNotFound
}

func TestRunExecutionTokenLifecycle(t *testing.T) {
	secret, hash, err := NewRunExecutionToken()
	if err != nil {
		t.Fatalf("NewRunExecutionToken failed: %v", err)
	}
	if !IsRunExecutionToken(secret) {
		t.Fatalf("expected ofx_run_ prefix, got %q", secret)
	}
	if len(hash) != 32 {
		t.Fatalf("expected 32-byte sha256 hash, got %d", len(hash))
	}
	if !bytes.Equal(hash, HashRunExecutionToken(secret)) {
		t.Fatalf("HashRunExecutionToken mismatch")
	}

	svc := Service{
		Store: fakeRunTokenStore{
			hash:   hash,
			userID: "user-1",
			scope:  RunScope{RunID: "run-1", OrganizationID: "org-1", SpaceID: "space-1", AgentID: "agent-1"},
		},
	}

	principal, err := svc.AuthenticateRunExecutionToken(context.Background(), secret)
	if err != nil {
		t.Fatalf("AuthenticateRunExecutionToken failed: %v", err)
	}
	if principal.UserID != "user-1" || principal.RunScope == nil || principal.RunScope.RunID != "run-1" || principal.RunScope.OrganizationID != "org-1" {
		t.Fatalf("unexpected principal: %+v", principal)
	}

	for _, bad := range []string{"", "ofx_pat_" + strings.Repeat("a", 43), "ofx_run_short", "ofx_run_" + strings.Repeat("!", 43)} {
		if _, err := svc.AuthenticateRunExecutionToken(context.Background(), bad); !errors.Is(err, ErrSessionNotFound) {
			t.Fatalf("bad token %q: got err=%v, want ErrSessionNotFound", bad, err)
		}
	}
	other, _, err := NewRunExecutionToken()
	if err != nil {
		t.Fatalf("second NewRunExecutionToken failed: %v", err)
	}
	if _, err := svc.AuthenticateRunExecutionToken(context.Background(), other); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("unknown valid-format token: got err=%v, want ErrSessionNotFound", err)
	}
}
