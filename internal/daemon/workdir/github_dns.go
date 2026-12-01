package workdir

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"openfox/internal/platform/safehttp"
)

var (
	benchmarkIPv4 = netip.MustParsePrefix("198.18.0.0/15")
	benchmarkIPv6 = netip.MustParsePrefix("2001:2::/48")
)

// 仅对 GitHub 标准 HTTPS 地址的全组代理占位地址启用二次解析。
func githubFakeDNS(host, port string, ips []net.IPAddr) bool {
	if !strings.EqualFold(host, "github.com") || (port != "" && port != "443") || len(ips) == 0 {
		return false
	}
	for _, ip := range ips {
		addr, ok := netip.AddrFromSlice(ip.IP)
		if !ok || (!benchmarkIPv4.Contains(addr.Unmap()) && !benchmarkIPv6.Contains(addr)) {
			return false
		}
	}
	return true
}

func resolveGitHub(ctx context.Context) ([]net.IPAddr, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	// 固定服务地址和查询名，避免依赖故障解析器或发送用户的仓库路径。
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://1.1.1.1/dns-query?name=github.com&type=A", nil)
	if err != nil {
		return nil, ErrRepositoryUnavailable
	}
	req.Header.Set("Accept", "application/dns-json")
	client := safehttp.Client(safehttp.Options{})
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return nil, ErrRepositoryUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, ErrRepositoryUnavailable
	}
	return githubDNSAnswer(resp.Body)
}

func githubDNSAnswer(body io.Reader) ([]net.IPAddr, error) {
	var answer struct {
		Status *int
		TC     bool
		Answer []struct {
			Name string
			Type int
			Data string
		}
	}
	const limit = 16384
	raw, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil || len(raw) > limit || json.Unmarshal(raw, &answer) != nil || answer.Status == nil || *answer.Status != 0 || answer.TC {
		return nil, ErrRepositoryUnavailable
	}
	var ips []net.IPAddr
	for _, rr := range answer.Answer {
		if rr.Type != 1 || !strings.EqualFold(strings.TrimSuffix(rr.Name, "."), "github.com") {
			continue
		}
		ip := net.ParseIP(rr.Data).To4()
		if !safehttp.IPAllowed(ip) {
			return nil, ErrRepositoryUnavailable
		}
		ips = append(ips, net.IPAddr{IP: ip})
	}
	if len(ips) == 0 {
		return nil, ErrRepositoryUnavailable
	}
	return ips, nil
}
