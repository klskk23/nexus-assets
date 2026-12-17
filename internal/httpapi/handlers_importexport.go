package httpapi

import (
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/klskk23/nexus-assets/internal/i18n"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/auth"
	"github.com/klskk23/nexus-assets/internal/importer"
)

// maxUploadBytes caps an uploaded file. A stocktake spreadsheet is measured in
// kilobytes; anything far larger is a mistake, and reading it into memory first
// is what makes the all-or-nothing transaction possible.
const maxUploadBytes = 8 << 20 // 8 MiB

func (s *Server) importTemplate(c *gin.Context) {
	body, err := s.importer.Template(c.Request.Context(), LangOf(c), c.Param("id"))
	if err != nil {
		FailErr(c, err)
		return
	}
	attachCSV(c, "import-template.csv", body)
}

func (s *Server) importPreview(c *gin.Context) {
	categoryID, file, ok := s.readUpload(c)
	if !ok {
		return
	}
	actor, _ := auth.CurrentUser(c)

	report, err := s.importer.Preview(c.Request.Context(), LangOf(c), categoryID, actor.ID, file)
	if err != nil {
		if errors.Is(err, asset.ErrSchemaStale) {
			FailErr(c, err)
			return
		}
		Fail(c, http.StatusUnprocessableEntity, CodeValidationFailed, userText(c, err), nil)
		return
	}
	c.JSON(http.StatusOK, report)
}

func (s *Server) importCommit(c *gin.Context) {
	categoryID, file, ok := s.readUpload(c)
	if !ok {
		return
	}
	actor, _ := auth.CurrentUser(c)

	res, err := s.importer.Commit(c.Request.Context(), LangOf(c), categoryID, actor.ID, file)
	if err != nil {
		if errors.Is(err, asset.ErrSchemaStale) {
			FailErr(c, err)
			return
		}
		// The report travels with the refusal so the page can keep showing
		// which rows are in the way instead of just saying it failed.
		c.AbortWithStatusJSON(http.StatusUnprocessableEntity, gin.H{
			"error": gin.H{
				"code":    CodeValidationFailed,
				"message": userText(c, err),
			},
			"report": res.Report,
		})
		return
	}
	c.JSON(http.StatusCreated, res)
}

// readUpload pulls the category and the file off a multipart request.
func (s *Server) readUpload(c *gin.Context) (string, *strings.Reader, bool) {
	// Bounded before anything parses it (decision 239): the size check below
	// used to run after gin had read the whole multipart body -- into memory,
	// then onto a disk the scratch image does not have. The slack is for the
	// form's other parts and boundaries.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadBytes+64<<10)
	if err := c.Request.ParseMultipartForm(maxUploadBytes); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			FailMsg(c, http.StatusRequestEntityTooLarge, CodeValidationFailed, i18n.KeyUploadTooLarge)
			return "", nil, false
		}
		// Any other failure means the body is not a usable form. The checks
		// below then find no category or no file and name the part that is
		// missing, which says more than "malformed" would.
	}
	categoryID := c.PostForm("category_id")
	if categoryID == "" {
		FailField(c, http.StatusBadRequest, "category_id", i18n.KeyImportNeedCat)
		return "", nil, false
	}

	header, err := c.FormFile("file")
	if err != nil {
		FailField(c, http.StatusBadRequest, "file", i18n.KeyImportNeedFile)
		return "", nil, false
	}
	if header.Size > maxUploadBytes {
		FailMsg(c, http.StatusRequestEntityTooLarge, CodeValidationFailed, i18n.KeyUploadTooLarge)
		return "", nil, false
	}

	f, err := header.Open()
	if err != nil {
		FailErr(c, err)
		return "", nil, false
	}
	// The upload is read, never written to.
	defer func() { _ = f.Close() }()

	// ReadFull: one Read may return less than was asked for.
	buf := make([]byte, header.Size)
	if _, err := io.ReadFull(f, buf); err != nil {
		FailErr(c, err)
		return "", nil, false
	}
	return categoryID, strings.NewReader(string(buf)), true
}

func (s *Server) exportCSV(c *gin.Context) {
	// Ticked rows are a different request from a filter: the selection can span
	// categories, and past the fixed columns a category's columns are its own
	// fields -- so it comes back as one file per category, zipped when there is
	// more than one.
	if raw, ok := c.GetQuery("ids"); ok {
		s.exportSelected(c, raw)
		return
	}

	// The same filter the list page uses, so the export matches what the person
	// is looking at.
	f := asset.ListFilter{
		Q:                  c.Query("q"),
		CategoryID:         c.Query("category_id"),
		IncludeDescendants: c.DefaultQuery("include_descendants", "true") != "false",
		// No holder_include_descendants here, and that is a decision rather
		// than an omission: an export answers "this batch", and rolling a
		// subtree in would quietly add a few hundred rows to a file somebody
		// is about to send on.
		Status:      c.Query("status"),
		OwnerID:     c.Query("owner_id"),
		ModelID:     c.Query("model_id"),
		HolderType:  c.Query("holder_type"),
		HolderID:    c.Query("holder_id"),
		AttrFilters: map[string]string{},
	}
	for k, v := range c.Request.URL.Query() {
		if key, ok := strings.CutPrefix(k, "attr."); ok && key != "" && len(v) > 0 {
			f.AttrFilters[key] = v[0]
		}
	}

	// Absent means every field the category has; present -- even empty --
	// means exactly these, so "only the fixed columns" can be asked for.
	var keys []string
	if raw, ok := c.GetQuery("fields"); ok {
		keys = []string{}
		for _, k := range strings.Split(raw, ",") {
			if k = strings.TrimSpace(k); k != "" {
				keys = append(keys, k)
			}
		}
	}

	body, err := s.importer.Export(c.Request.Context(), LangOf(c), f, keys)
	if err != nil {
		if errors.Is(err, importer.ErrExportNeedsCategory) {
			FailField(c, http.StatusUnprocessableEntity, "category_id", i18n.KeyExportNeedCat)
			return
		}
		FailErr(c, err)
		return
	}
	attachCSV(c, "assets.csv", body)
}

func attachCSV(c *gin.Context, name string, body []byte) {
	c.Header("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	c.Data(http.StatusOK, "text/csv; charset=utf-8", body)
}

var _ = importer.Report{}

// exportSelected renders the ticked devices, one CSV per category.
func (s *Server) exportSelected(c *gin.Context, raw string) {
	var ids []string
	for _, id := range strings.Split(raw, ",") {
		if id = strings.TrimSpace(id); id != "" {
			ids = append(ids, id)
		}
	}

	files, err := s.importer.ExportSelected(c.Request.Context(), LangOf(c), ids)
	if err != nil {
		if errors.Is(err, importer.ErrExportNeedsCategory) {
			// Nothing ticked, or nothing that still exists: the same refusal as
			// an export with no category, because it is the same hole -- there
			// is no category to take columns from.
			FailField(c, http.StatusUnprocessableEntity, "ids", i18n.KeyExportNeedCat)
			return
		}
		FailErr(c, err)
		return
	}

	// One category, one file: zipping a single CSV would make everybody open an
	// archive to reach the thing they asked for.
	if len(files) == 1 {
		attachCSV(c, files[0].Name, files[0].Body)
		return
	}

	body, err := importer.Zip(files)
	if err != nil {
		FailErr(c, err)
		return
	}
	c.Header("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape("assets.zip"))
	c.Data(http.StatusOK, "application/zip", body)
}
