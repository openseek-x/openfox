package collaboration

import "context"

type botAuthorKey struct{}

func WithBotAuthor(ctx context.Context, botID string) context.Context {
	return context.WithValue(ctx, botAuthorKey{}, botID)
}
func BotAuthor(ctx context.Context) string {
	botID, _ := ctx.Value(botAuthorKey{}).(string)
	return botID
}
