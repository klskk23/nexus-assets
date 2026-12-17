package importer

import (
	"strconv"
	"strings"
)

// formulaLeads are the first characters that make a spreadsheet treat a cell
// as something to run rather than text to show.
const formulaLeads = "=+-@\t\r"

// defuse prefixes a cell a spreadsheet would run with an apostrophe, which
// spreadsheets read as "this is text" and do not display (decision 240).
// Anybody who can edit a note or a text field could otherwise plant
// =HYPERLINK(...) or a DDE payload for whoever opens the next export.
//
// A plain number is not a formula, so -20 and +5 are written as they are --
// a column of negative readings must not turn into text.
func defuse(cell string) string {
	if cell == "" || !strings.ContainsRune(formulaLeads, rune(cell[0])) {
		return cell
	}
	if _, err := strconv.ParseFloat(cell, 64); err == nil {
		return cell
	}
	return "'" + cell
}

// undefuse removes exactly the apostrophe defuse adds, so a value exported and
// imported again is the value it was. An apostrophe before anything else is
// somebody's data and stays.
func undefuse(cell string) string {
	if len(cell) > 1 && cell[0] == '\'' && strings.ContainsRune(formulaLeads, rune(cell[1])) {
		return cell[1:]
	}
	return cell
}

// defuseAll defuses a record in place and returns it.
func defuseAll(rec []string) []string {
	for i, cell := range rec {
		rec[i] = defuse(cell)
	}
	return rec
}
