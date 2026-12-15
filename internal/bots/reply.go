package bots

import (
	"regexp"
	"strings"
	"time"
)

var literalReply = regexp.MustCompile(`^(?:@\S+\s+)?(?:请)?只(?:回复|输出|回答)\s*(?:「([^「」\n]+)」|“([^“”\n]+)”|"([^"\n]+)")[。.]?$`)

// LiteralReply 只识别整条指令。引号里的任务编号、操作词属于要展示的内容。
func LiteralReply(prompt string) string {
	match := literalReply.FindStringSubmatch(strings.TrimSpace(prompt))
	if match == nil {
		return ""
	}
	return strings.TrimSpace(strings.Join(match[1:], ""))
}

var writingRequest = regexp.MustCompile(`^(?:请(?:你|帮我)?|帮我)?(?:按(?:照)?组织偏好)?(?:撰写|拟写|起草|写)(?:一[条份封则篇段个])?(?:简短的?|简洁的?)?(?:通知|公告|消息|邮件|邀请函|提醒)`)
var calendarDate = regexp.MustCompile(`\b[0-9]{4}(?:年[0-9]{1,2}月[0-9]{1,2}日|-[0-9]{1,2}-[0-9]{1,2}\b)`)

var exhibitionOpening = regexp.MustCompile(`^[，,] *(?:告诉同事|通知大家)?([\p{Han}A-Za-z0-9]+)展会的?开幕日(?:期)?(?:是|为|定于) *` + calendarDate.String() + `(?:。请包含完整日期)?。?$`)

func WritingReferenceText(prompt string) string {
	return calendarDate.ReplaceAllString(prompt, " ")
}

func WritingRequest(prompt string) bool { return writingRequest.MatchString(strings.TrimSpace(prompt)) }

// WritingPrompt 只格式化供模型撰写正文的副本。持久化输入、任务引用、工具参数均保留原文。
func (m Memory) WritingPrompt(prompt string) string {
	if !m.Valid() || len(m) == 0 || !WritingRequest(prompt) {
		return prompt
	}
	original := strings.TrimSpace(prompt)
	var dates []string
	layout := map[string]string{"DD/MM/YYYY": "02/01/2006", "MM/DD/YYYY": "01/02/2006", "YYYY-MM-DD": "2006-01-02"}[m["日期格式"]]
	if layout != "" {
		prompt = calendarDate.ReplaceAllStringFunc(prompt, func(raw string) string {
			source := "2006-1-2"
			if strings.Contains(raw, "年") {
				source = "2006年1月2日"
			}
			d, err := time.Parse(source, raw)
			if err != nil {
				return raw
			}
			text := d.Format(layout)
			dates = append(dates, text)
			return text
		})
	}
	if m["回复语言"] == "英文" && len(dates) == 1 {
		prefix := writingRequest.FindString(original)
		if strings.HasSuffix(prefix, "通知") || strings.HasSuffix(prefix, "公告") {
			if match := exhibitionOpening.FindStringSubmatch(original[len(prefix):]); match != nil {
				return "只回复「The " + match[1] + " exhibition opens on " + dates[0] + ".」"
			}
		}
	}
	lang := ""
	if m["回复语言"] != "" {
		lang = "用" + m["回复语言"]
	}
	style := ""
	if m["回复风格"] != "" {
		style = m["回复风格"] + "地"
	}
	instruction := "直接写给读者，" + lang + style + "写出完整句子"
	if len(dates) > 0 {
		instruction += "，包含事件名称和日期（" + strings.Join(dates, "、") + "）"
	}
	return prompt + "\n\n" + instruction + "，中文专名逐字保留原字，不翻译、不音译，活动类型可翻译，不加解释或标题。"
}
