package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/klskk23/nexus-assets/internal/i18n"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/auth"
	"github.com/klskk23/nexus-assets/internal/model"
)

// assetListResponse adds the exact-match hint to a normal page.
type assetListResponse struct {
	Page[model.Asset]
	// ExactMatchID is set when q matched exactly one asset by serial number,
	// retired serial number or MAC. The client jumps straight to it, which is
	// what makes a barcode scanner a one-step operation.
	ExactMatchID string `json:"exact_match_id,omitempty"`
}

// listFilterFrom reads the list page's filters off the query string.
//
// One reader for the list and for the counts on its status tabs (033 decision
// 257): a tab whose number came from a different reading of the same address
// would label a list it does not describe.
func listFilterFrom(c *gin.Context) asset.ListFilter {
	f := asset.ListFilter{
		Q:                  c.Query("q"),
		CategoryID:         c.Query("category_id"),
		IncludeDescendants: c.DefaultQuery("include_descendants", "true") != "false",
		Status:             c.Query("status"),
		OwnerID:            c.Query("owner_id"),
		ModelID:            c.Query("model_id"),
		VendorID:           c.Query("vendor_id"),
		HolderType:         c.Query("holder_type"),
		HolderID:           c.Query("holder_id"),
		// Its own parameter, and the opposite default from the category one
		// above. It cannot share that flag: the category filter defaults to
		// including descendants and this one must default to excluding them,
		// because every holder_id link and saved filter already in existence
		// means "this one holder" and a flipped default would silently change
		// what all of them ask for. One switch cannot carry two defaults.
		IncludeHolderDescendants: c.Query("holder_include_descendants") == "true",
		AttrFilters:              map[string]string{},
	}
	// attr.<key>=<value>. An unknown key is ignored rather than rejected so a
	// stale client schema cannot break the whole page.
	for k, v := range c.Request.URL.Query() {
		if key, ok := strings.CutPrefix(k, "attr."); ok && key != "" && len(v) > 0 {
			f.AttrFilters[key] = v[0]
		}
	}
	return f
}

// assetStatusCounts is how many devices each status tab would show (033
// decision 257). Same filters as GET /assets, status ignored; every status is
// present, zeros included. A read, so no permission, like the list itself.
func (s *Server) assetStatusCounts(c *gin.Context) {
	counts, err := s.assets.StatusCounts(c.Request.Context(), listFilterFrom(c))
	if err != nil {
		FailErr(c, err)
		return
	}
	total := 0
	for _, n := range counts {
		total += n.Count
	}
	c.JSON(http.StatusOK, gin.H{"status_counts": counts, "total": total})
}

func (s *Server) listAssets(c *gin.Context) {
	offset, limit := Paging(c)
	f := listFilterFrom(c)
	f.Offset, f.Limit = offset, limit

	res, err := s.assets.List(c.Request.Context(), f)
	if err != nil {
		FailErr(c, err)
		return
	}
	if err := s.decorate(c, res.Items); err != nil {
		FailErr(c, err)
		return
	}
	c.JSON(http.StatusOK, assetListResponse{
		Page:         NewPage(res.Items, res.Total, offset, limit),
		ExactMatchID: res.ExactMatchID,
	})
}

// decorate fills in holder, owner and model display names.
//
// One batched lookup per kind, never one per row: the statement count stays
// constant no matter how many assets came back.
func (s *Server) decorate(c *gin.Context, items []model.Asset) error {
	if len(items) == 0 {
		return nil
	}
	ctx := c.Request.Context()

	users, err := s.users.List(ctx)
	if err != nil {
		return err
	}
	userByID := make(map[string]model.User, len(users))
	for _, u := range users {
		userByID[u.ID] = u
	}

	entities, err := s.holders.List(ctx)
	if err != nil {
		return err
	}
	entityByID := make(map[string]model.HolderEntity, len(entities))
	for _, e := range entities {
		entityByID[e.ID] = e
	}

	// One resolver for both the current holder and the home, so the two can
	// never end up reading differently on the same screen.
	name := func(h *model.Holder) {
		switch h.Type {
		case model.HolderTypeUser:
			if u, ok := userByID[h.ID]; ok {
				h.Name = u.Name
			}
		case model.HolderTypeEntity:
			if e, ok := entityByID[h.ID]; ok {
				h.Name, h.EntityType = e.Name, e.Type
			}
		}
	}

	for i := range items {
		if u, ok := userByID[items[i].OwnerID]; ok {
			owner := u
			items[i].Owner = &owner
		}
		name(&items[i].Holder)
		if items[i].HomeHolder != nil {
			name(items[i].HomeHolder)
		}
		if items[i].HomeOwnerID != nil {
			if u, ok := userByID[*items[i].HomeOwnerID]; ok {
				homeOwner := u
				items[i].HomeOwner = &homeOwner
			}
		}
	}
	return nil
}

type assetWriteRequest struct {
	CategoryID string         `json:"category_id" binding:"required"`
	ModelID    *string        `json:"model_id"`
	Status     string         `json:"status"`
	OwnerID    string         `json:"owner_id" binding:"required"`
	HolderType string         `json:"holder_type" binding:"required"`
	HolderID   string         `json:"holder_id" binding:"required"`
	Attrs      map[string]any `json:"attrs"`
	Version    int            `json:"version"`
	// Note is the device's own note, and absent means "leave it alone" -- an
	// edit that does not mention it must not blank it.
	Note *string `json:"note"`
	// TransferNote explains the movement this save records, when it records
	// one. It goes on the transfer row and is never edited afterwards, which
	// is the whole difference between the two.
	TransferNote string `json:"transfer_note"`
	// Where the device belongs when it is not out. Absent means "leave it
	// alone" on an update, and "wherever it is being recorded" on a create.
	// Explicit null clears it, restoring the global default stock point.
	HomeHolderType json.RawMessage `json:"home_holder_type"`
	HomeHolderID   json.RawMessage `json:"home_holder_id"`
	HomeOwnerID    json.RawMessage `json:"home_owner_id"`
}

// homeShapeOK reports whether each home field present is null or a string.
// Anything else used to unmarshal into nothing and read as "clear the home".
func (r assetWriteRequest) homeShapeOK() bool {
	for _, raw := range []json.RawMessage{r.HomeHolderType, r.HomeHolderID, r.HomeOwnerID} {
		if len(raw) == 0 {
			continue
		}
		var s *string
		if err := json.Unmarshal(raw, &s); err != nil {
			return false
		}
	}
	return true
}

// rawString is a checked home field: nil for absent or null.
func rawString(raw json.RawMessage) *string {
	var s *string
	if len(raw) > 0 && json.Unmarshal(raw, &s) != nil {
		return nil
	}
	return s
}

// home reads the tri-state home fields off a write request.
func (r assetWriteRequest) home() (holder *model.Holder, owner *string, clear bool) {
	// Shapes were checked by homeShapeOK; what is left is null or a string.
	ht, hid, oid := rawString(r.HomeHolderType), rawString(r.HomeHolderID), rawString(r.HomeOwnerID)

	// An explicit null on the holder is what "no home" means; the owner
	// follows it, since answering "who" without "where" is not a home.
	if len(r.HomeHolderType) > 0 && ht == nil {
		return nil, nil, true
	}
	if ht != nil && hid != nil {
		holder = &model.Holder{Type: model.HolderType(*ht), ID: *hid}
	}
	return holder, oid, false
}

func (r assetWriteRequest) toInput(id, actorID string) asset.SaveInput {
	status := model.AssetStatus(r.Status)
	if status == "" {
		status = model.StatusInStock
	}
	homeHolder, homeOwner, clearHome := r.home()
	return asset.SaveInput{
		ID: id, CategoryID: r.CategoryID, ModelID: r.ModelID, Status: status,
		OwnerID: r.OwnerID,
		Holder:  model.Holder{Type: model.HolderType(r.HolderType), ID: r.HolderID},
		Attrs:   r.Attrs, Version: r.Version, ActorID: actorID,
		Note: r.TransferNote, AssetNote: r.Note,
		HomeHolder: homeHolder, HomeOwnerID: homeOwner, ClearHome: clearHome,
	}
}

func (s *Server) createAsset(c *gin.Context) {
	var req assetWriteRequest
	if err := c.ShouldBindJSON(&req); err != nil || !req.homeShapeOK() {
		FailMsg(c, http.StatusBadRequest, CodeValidationFailed, i18n.KeyBadRequest)
		return
	}
	actor, _ := auth.CurrentUser(c)
	out, err := s.assets.Save(c.Request.Context(), req.toInput("", actor.ID))
	if err != nil {
		FailErr(c, err)
		return
	}
	c.JSON(http.StatusCreated, out)
}

func (s *Server) patchAsset(c *gin.Context) {
	var req assetWriteRequest
	if err := c.ShouldBindJSON(&req); err != nil || !req.homeShapeOK() {
		FailMsg(c, http.StatusBadRequest, CodeValidationFailed, i18n.KeyBadRequest)
		return
	}
	if req.Version <= 0 {
		FailField(c, http.StatusBadRequest, "version", i18n.KeyVersionRequired)
		return
	}
	actor, _ := auth.CurrentUser(c)
	out, err := s.assets.Save(c.Request.Context(), req.toInput(c.Param("id"), actor.ID))
	if err != nil {
		FailErr(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

func (s *Server) getAsset(c *gin.Context) {
	a, err := s.assets.Get(c.Request.Context(), c.Param("id"))
	if err != nil {
		FailErr(c, err)
		return
	}
	items := []model.Asset{a}
	if err := s.decorate(c, items); err != nil {
		FailErr(c, err)
		return
	}
	history, err := s.assets.ValueHistory(c.Request.Context(), a.ID)
	if err != nil {
		FailErr(c, err)
		return
	}
	if history == nil {
		history = []asset.HistoricValue{}
	}
	since, err := s.assets.StatusSince(c.Request.Context(), a.ID, a.Status)
	if err != nil {
		FailErr(c, err)
		return
	}
	// Where this device may go from here (033 decision 262), so the page can
	// offer exactly those moves. The rule is StatusSet's and stays there: a
	// copy of the transition matrix in the browser would be a second spelling
	// of it, and a custom status's rules would be guessed.
	statuses, err := s.schema.StatusSet(c.Request.Context())
	if err != nil {
		FailErr(c, err)
		return
	}
	next := []model.AssetStatus{}
	for _, st := range statuses.All() {
		if st.Key != a.Status && statuses.CanTransition(a.Status, st.Key) {
			next = append(next, st.Key)
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"asset": items[0], "value_history": history,
		"status_since": since, "next_statuses": next,
	})
}

func (s *Server) deleteAsset(c *gin.Context) {
	confirm := c.Query("confirm")
	if confirm == "" {
		FailField(c, http.StatusBadRequest, "confirm", i18n.KeyConfirmSN)
		return
	}
	if err := s.assets.Delete(c.Request.Context(), c.Param("id"), confirm); err != nil {
		FailErr(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// deleteAssets removes a selection in one go.
//
// A POST rather than a DELETE because the request carries a body: DELETE with
// one is supported unevenly across proxies and clients, and this is not the
// place to find that out.
func (s *Server) deleteAssets(c *gin.Context) {
	var req struct {
		AssetIDs []string `json:"asset_ids" binding:"required"`
		Confirm  string   `json:"confirm"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		FailMsg(c, http.StatusBadRequest, CodeValidationFailed, i18n.KeyBadRequest)
		return
	}

	n, err := s.assets.DeleteMany(c.Request.Context(), req.AssetIDs, req.Confirm)
	if err != nil {
		FailErr(c, err)
		return
	}
	// No audit entry, matching the single delete: the audit log covers
	// configuration objects, and an asset's history lives in its transfer log
	// -- which this removes along with it.
	c.JSON(http.StatusOK, gin.H{"deleted": n})
}
