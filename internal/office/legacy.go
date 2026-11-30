package office

import (
	"bytes"
	"path"
	"strings"
)

const (
	// LegacyDOC 与 LegacyXLS 对应旧版 OLE2 二进制 Office 文档；
	// 不参与 OOXML 的 Read / 批注定位修改，仅用于安全识别与受控预览。
	LegacyDOC = "application/msword"
	LegacyXLS = "application/vnd.ms-excel"
	TSV       = "text/tab-separated-values"
)

// ole2Header 是 Compound File Binary Format (OLE2) 的 8 字节文件头魔数。
var ole2Header = []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}

// LegacyMIME 判断 MIME 是否为支持的旧版 Office 二进制文档类型。
func LegacyMIME(value string) bool {
	return value == LegacyDOC || value == LegacyXLS
}

// LegacyMIMEForName 根据扩展名返回对应的旧版 Office MIME。
func LegacyMIMEForName(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".doc":
		return LegacyDOC
	case ".xls":
		return LegacyXLS
	}
	return ""
}

// LegacyKindForMIME 将旧版 Office MIME 映射为转换器识别的扩展名种类。
func LegacyKindForMIME(value string) string {
	switch value {
	case LegacyDOC:
		return "doc"
	case LegacyXLS:
		return "xls"
	}
	return ""
}

// PreviewKindForName 返回可用于隔离 LibreOffice PDF 预览的 Office 文件种类。
func PreviewKindForName(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".docx":
		return "docx"
	case ".xlsx":
		return "xlsx"
	case ".pptx":
		return "pptx"
	case ".doc":
		return "doc"
	case ".xls":
		return "xls"
	}
	return ""
}

// OLE2Envelope 校验数据是否具有合法的 OLE2 二进制文件头且不超过大小上限。
func OLE2Envelope(data []byte) bool {
	return len(data) >= len(ole2Header) && len(data) <= MaxBytes && bytes.HasPrefix(data, ole2Header)
}
