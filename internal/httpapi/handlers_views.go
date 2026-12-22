package httpapi

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/klskk23/nexus-assets/internal/auth"
	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/views"
)

// Saved views on the asset list (033 decision 258). Under /me because they
// are the caller's own: no permission is needed and none would mean anything,
// since nobody can reach another account's views through these routes.

func (s *Server) listViews(c *gin.Context) {
	u, _ := auth.CurrentUser(c)
	list, err := s.views.List(c.Request.Context(), u.ID)
	if err != nil {
		viewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, list)
}

func (s *Server) createView(c *gin.Context) {
	u, _ := auth.CurrentUser(c)
	var req struct {
		Name  string `json:"name"`
		Query string `json:"query"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		FailMsg(c, http.StatusBadRequest, CodeValidationFailed, i18n.KeyBadRequest)
		return
	}
	name, err := views.NormaliseName(req.Name)
	if err != nil {
		viewFail(c, err)
		return
	}
	query, err := views.NormaliseQuery(req.Query)
	if err != nil {
		viewFail(c, err)
		return
	}
	v, err := s.views.Create(c.Request.Context(), u.ID, name, query)
	if err != nil {
		viewFail(c, err)
		return
	}
	c.JSON(http.StatusCreated, v)
}

func (s *Server) patchView(c *gin.Context) {
	u, _ := auth.CurrentUser(c)
	var req struct {
		Name  *string `json:"name"`
		Query *string `json:"query"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || (req.Name == nil && req.Query == nil) {
		FailMsg(c, http.StatusBadRequest, CodeValidationFailed, i18n.KeyBadRequest)
		return
	}
	if req.Name != nil {
		name, err := views.NormaliseName(*req.Name)
		if err != nil {
			viewFail(c, err)
			return
		}
		req.Name = &name
	}
	if req.Query != nil {
		query, err := views.NormaliseQuery(*req.Query)
		if err != nil {
			viewFail(c, err)
			return
		}
		req.Query = &query
	}
	v, err := s.views.Update(c.Request.Context(), u.ID, c.Param("id"), req.Name, req.Query)
	if err != nil {
		viewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

func (s *Server) deleteView(c *gin.Context) {
	u, _ := auth.CurrentUser(c)
	if err := s.views.Delete(c.Request.Context(), u.ID, c.Param("id")); err != nil {
		viewFail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// viewFail answers the views store's refusals. Another account's view is a
// 404, the same as one that never existed.
func viewFail(c *gin.Context, err error) {
	lang := LangOf(c)
	var fe *views.FieldError
	switch {
	case errors.As(err, &fe):
		status, code := http.StatusUnprocessableEntity, CodeValidationFailed
		if errors.Is(err, views.ErrTaken) {
			status, code = http.StatusConflict, CodeUniqueConflict
		}
		msg := i18n.Text(fe.Err, lang)
		Fail(c, status, code, msg, map[string]string{fe.Field: msg})
	case errors.Is(err, views.ErrNotFound):
		FailMsg(c, http.StatusNotFound, CodeNotFound, i18n.KeyNotFound)
	case errors.Is(err, views.ErrTooMany):
		Fail(c, http.StatusUnprocessableEntity, CodeValidationFailed, i18n.Text(err, lang), nil)
	default:
		FailErr(c, err)
	}
}
