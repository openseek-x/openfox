package office

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLegacyOfficeHelpers(t *testing.T) {
	if !LegacyMIME(LegacyDOC) || !LegacyMIME(LegacyXLS) || LegacyMIME(DOCX) || LegacyMIME("application/octet-stream") {
		t.Fatal("unexpected LegacyMIME result")
	}
	if LegacyMIMEForName("report.DOC") != LegacyDOC || LegacyMIMEForName("sheet.xls") != LegacyXLS || LegacyMIMEForName("a.docx") != "" {
		t.Fatal("unexpected LegacyMIMEForName result")
	}
	if PreviewKindForName("a.doc") != "doc" || PreviewKindForName("b.xls") != "xls" || PreviewKindForName("c.docx") != "docx" || PreviewKindForName("d.txt") != "" {
		t.Fatal("unexpected PreviewKindForName result")
	}
	valid := []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x01}
	if !OLE2Envelope(valid) {
		t.Fatal("expected valid OLE2 header")
	}
	if OLE2Envelope([]byte("not ole2")) || OLE2Envelope([]byte{0xd0, 0xcf}) {
		t.Fatal("expected invalid OLE2 header to be rejected")
	}
}

func TestPreviewConversionSupportsLegacyDocAndXls(t *testing.T) {
	for _, kind := range []string{"doc", "xls"} {
		t.Run(kind, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if err := r.ParseMultipartForm(12 << 20); err != nil {
					t.Fatal(err)
				}
				defer r.MultipartForm.RemoveAll()
				files := r.MultipartForm.File["files"]
				if len(files) != 1 || files[0].Filename != "document."+kind {
					t.Fatalf("unexpected filename: %+v", files)
				}
				_, _ = w.Write([]byte("%PDF-1.7\nlegacy"))
			}))
			defer server.Close()
			pdf, err := NewPreview(server.URL).PDF(context.Background(), []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}, kind)
			if err != nil || string(pdf) != "%PDF-1.7\nlegacy" {
				t.Fatalf("unexpected result: %q %v", pdf, err)
			}
		})
	}
}
