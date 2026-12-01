package workdir

import (
	"context"
	"net"
	"os"
	"strings"
	"testing"
	"time"
)

func TestGitHubFakeDNS(t *testing.T) {
	for _, tc := range []struct {
		host, port string
		ips        []string
		want       bool
	}{
		{"github.com", "", []string{"198.18.0.53", "2001:2::31"}, true},
		{"GitHub.com", "443", []string{"198.19.0.1"}, true},
		{"github.com", "", nil, false},
		{"git.example.org", "", []string{"198.18.0.53"}, false},
		{"github.com", "8443", []string{"198.18.0.53"}, false},
		{"github.com", "", []string{"198.18.0.53", "127.0.0.1"}, false},
		{"github.com", "", []string{"140.82.114.3"}, false},
	} {
		var ips []net.IPAddr
		for _, s := range tc.ips {
			ips = append(ips, net.IPAddr{IP: net.ParseIP(s)})
		}
		if got := githubFakeDNS(tc.host, tc.port, ips); got != tc.want {
			t.Errorf("%+v: %v", tc, got)
		}
	}
}

func TestGitHubDNSAnswer(t *testing.T) {
	for _, tc := range []struct {
		body string
		ok   bool
	}{
		{`{"Status":0,"Answer":[{"name":"github.com.","type":1,"data":"140.82.114.3"}]}`, true},
		{`{"Status":0,"Answer":[{"name":"github.com","type":1,"data":"8.8.8.8"},{"name":"github.com","type":1,"data":"127.0.0.1"}]}`, false},
		{`{"Status":3}`, false}, {`{}`, false}, {`bad`, false},
		{`{"Status":0,"Answer":[{"name":"elsewhere","type":1,"data":"8.8.8.8"}]}`, false},
	} {
		_, err := githubDNSAnswer(strings.NewReader(tc.body))
		if (err == nil) != tc.ok {
			t.Errorf("body=%s err=%v", tc.body, err)
		}
	}
}

func TestGitHubFakeDNSLiveCheckout(t *testing.T) {
	if os.Getenv("OPENFOX_TEST_PUBLIC_GIT") != "1" {
		t.Skip("requires public GitHub and DNS access")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pin, err := repositoryPin(ctx, "github.com", "", false, []net.IPAddr{{IP: net.ParseIP("198.18.0.53")}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repositoryGit(ctx, t.TempDir(), "-c", pin, "clone", "--depth=1", "--", "https://github.com/octocat/Hello-World.git", "."); err != nil {
		t.Fatal(err)
	}
}
