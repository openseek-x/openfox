package identity

// OPE-40 · Run 执行期短生命周期 CLI 令牌（ofx_run_）：
// 绑定单次正在运行的 Run、所属组织、空间、Agent 与发起人；Run 结束、取消或租约过期后自动失效。

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strings"
)

const (
	// RunExecutionTokenPrefix 是 Run 执行期 CLI 令牌的固定前缀。
	RunExecutionTokenPrefix = "ofx_run_"
)

var runTokenSecretPattern = regexp.MustCompile(`^ofx_run_[A-Za-z0-9]{43}$`)

// RunScope 表示本次认证来自某个正在执行的 Agent Run，用于组织隔离、服务端护栏与可信操作回执。
type RunScope struct {
	Bot            bool
	RunID          string
	OrganizationID string
	SpaceID        string
	AgentID        string
}

// RunTokenStore 是可选的 Run 令牌认证存储接口，避免影响只关心会话认证的测试替身。
type RunTokenStore interface {
	AuthenticateRunExecutionToken(ctx context.Context, tokenHash []byte) (userID string, scope RunScope, err error)
}

// NewRunExecutionToken 生成 Run 执行期明文令牌与 SHA-256 哈希。
func NewRunExecutionToken() (secret string, tokenHash []byte, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", nil, fmt.Errorf("generate run execution token: %w", err)
	}
	random := new(big.Int).SetBytes(raw).Text(62)
	random = strings.Repeat("0", tokenSecretLength-len(random)) + random
	secret = RunExecutionTokenPrefix + random
	return secret, HashRunExecutionToken(secret), nil
}

// HashRunExecutionToken 返回 Run 执行期令牌的 SHA-256，数据库只存哈希。
func HashRunExecutionToken(secret string) []byte {
	hash := sha256.Sum256([]byte(secret))
	return hash[:]
}

// IsRunExecutionToken 判断 Bearer 值是否以 ofx_run_ 开头。
func IsRunExecutionToken(value string) bool {
	return strings.HasPrefix(value, RunExecutionTokenPrefix)
}

// AuthenticateRunExecutionToken 校验 Run 执行期令牌并返回绑定了 RunScope 的发起人 Principal。
func (s Service) AuthenticateRunExecutionToken(ctx context.Context, secret string) (Principal, error) {
	store, ok := s.Store.(RunTokenStore)
	if !ok {
		return Principal{}, ErrSessionNotFound
	}
	if !runTokenSecretPattern.MatchString(secret) {
		return Principal{}, ErrSessionNotFound
	}
	userID, scope, err := store.AuthenticateRunExecutionToken(ctx, HashRunExecutionToken(secret))
	if errors.Is(err, ErrTokenNotFound) {
		return Principal{}, ErrSessionNotFound
	}
	if err != nil {
		return Principal{}, err
	}
	return Principal{UserID: userID, RunScope: &scope}, nil
}
