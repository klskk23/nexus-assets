package importer

import (
	"context"
	"strings"

	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/schema"
)

// lookups caches the name-to-id maps one file needs, so a 500-row import does
// not issue 500 lookups.
type lookups struct {
	modelsByName map[string]string
	// modelsByPair is keyed by name and vendor together, which is what makes a
	// model unique. The sheet has a vendor column for exactly the case the
	// name alone cannot answer.
	modelsByPair map[[2]string]string
	// ambiguousModels holds names carried by more than one vendor. Names are
	// unique per vendor, not globally, so a file naming just the model can be
	// genuinely undecidable -- and picking one would attach the wrong hardware
	// to a device without ever saying so.
	ambiguousModels map[string]bool
	// vendorsByName is every vendor on file, so a name in the vendor column
	// that belongs to nobody is told apart from one that simply does not make
	// this model. The two need different fixes (016, decision 107).
	vendorsByName map[string]string
	holdersByName map[string]model.HolderEntity
	// ambiguousHolders holds names more than one holder carries (decision
	// 245). UNIQUE(type, name, parent_id) lets a 机房 hang under each company,
	// and a sheet that names only "机房" cannot say which.
	ambiguousHolders map[string]bool
	fieldByKey       map[string]model.BoundField
	// displayKey is the category's nominated identifier, so a preview row can
	// show the same label the asset will carry once it exists.
	displayKey   string
	categoryPath string
}

func (s *Service) buildLookups(ctx context.Context, snapshot *schema.SchemaSnapshot, categoryID string) (*lookups, error) {
	l := &lookups{
		modelsByName:     map[string]string{},
		modelsByPair:     map[[2]string]string{},
		ambiguousModels:  map[string]bool{},
		vendorsByName:    map[string]string{},
		holdersByName:    map[string]model.HolderEntity{},
		ambiguousHolders: map[string]bool{},
		fieldByKey:       map[string]model.BoundField{},
	}

	cat, err := snapshot.Category(categoryID)
	if err != nil {
		return nil, err
	}
	l.displayKey = cat.DisplayKey
	l.categoryPath = cat.Path

	// Every model, not only ones "registered under" this category: since 026 a
	// device of any category may be of any model, and the association that used
	// to narrow this is gone (029). It narrowed the wrong thing anyway -- a file
	// naming a model the category had not been associated with had that column
	// reported as unknown, which is the import refusing a device the entry form
	// would have accepted.
	for _, m := range snapshot.Models() {
		if m.ArchivedAt != nil {
			continue
		}
		name := strings.TrimSpace(m.Name)
		l.modelsByPair[[2]string{name, strings.TrimSpace(m.VendorName)}] = m.ID
		if _, dup := l.modelsByName[name]; dup {
			l.ambiguousModels[name] = true
			continue
		}
		l.modelsByName[name] = m.ID
	}

	// Every vendor, not only the ones making a model in this category: the
	// question the vendor column raises first is "is there such a vendor",
	// and answering "no" for a real vendor that happens to make nothing here
	// would send somebody off to create a duplicate.
	for _, v := range snapshot.Vendors() {
		l.vendorsByName[strings.TrimSpace(v.Name)] = v.ID
	}

	entities, err := s.holders.List(ctx)
	if err != nil {
		return nil, err
	}
	// Every entity on file is a candidate: archiving is gone, so an entity
	// that exists is one that can hold something.
	for _, e := range entities {
		name := strings.TrimSpace(e.Name)
		if _, dup := l.holdersByName[name]; dup {
			l.ambiguousHolders[name] = true
			continue
		}
		l.holdersByName[name] = e
	}

	// Labels for every possible column support mismatch diagnostics only.
	// Eligibility is resolved from the row's actual category and model; one
	// representative definition per key cannot decide that for mixed models.
	fields, err := snapshot.EveryPossibleField(categoryID)
	if err != nil {
		return nil, err
	}
	for _, f := range schema.ActiveFields(fields) {
		l.fieldByKey[f.Key] = f
	}
	return l, nil
}

// resolveModel maps a model, and the vendor beside it when the sheet gives
// one, to its id.
//
// A miss is an error, never a silently created model: an import that invents
// records turns one typo into a permanent piece of bad reference data.
//
// The vendor column is optional because most sheets do not need it -- a name
// that only one vendor carries resolves on its own. It is what settles the
// case that used to be a dead end: two suppliers with a product called X100,
// and no way to say which one this row means.
func (l *lookups) resolveModel(name, vendor string) (string, error) {
	name, vendor = strings.TrimSpace(name), strings.TrimSpace(vendor)
	if name == "" {
		return "", nil
	}
	if vendor != "" {
		// The vendor is an entity now, and the import creates no master data
		// -- the same rule that already applies to a holder or a model that is
		// not on file. A typo here would otherwise become a permanent vendor.
		if _, known := l.vendorsByName[vendor]; !known {
			return "", i18n.M(i18n.KeyImportVendorMissing, vendor)
		}
		id, ok := l.modelsByPair[[2]string{name, vendor}]
		if !ok {
			return "", i18n.M(i18n.KeyImportModelVendorMiss, vendor, name)
		}
		return id, nil
	}
	if l.ambiguousModels[name] {
		return "", i18n.M(i18n.KeyImportModelAmbig, name)
	}
	id, ok := l.modelsByName[name]
	if !ok {
		return "", i18n.M(i18n.KeyImportModelMissing, name)
	}
	return id, nil
}

// resolveHolder maps a location name to its entity.
func (l *lookups) resolveHolder(name string) (model.HolderEntity, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return model.HolderEntity{}, i18n.M(i18n.KeyImportHolderEmpty)
	}
	if l.ambiguousHolders[name] {
		return model.HolderEntity{}, i18n.M(i18n.KeyImportHolderAmbig, name)
	}
	e, ok := l.holdersByName[name]
	if !ok {
		return model.HolderEntity{}, i18n.M(i18n.KeyImportHolderMiss, name)
	}
	return e, nil
}
