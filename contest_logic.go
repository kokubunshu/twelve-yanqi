package main

import (
	"cmp"
	"encoding/json"
	"slices"
	"strings"
	"unicode"
)

// Suggestions are advisory only. Retain numbers and variant labels so e.g.
// a sequel or an FD is not treated as an exact match for the original.
func matchKey(text string) string {
	return strings.Map(func(r rune) rune {
		if r >= '！' && r <= '～' {
			r -= '！' - '!'
		}
		if unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsMark(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, text)
}

type matchSet map[string]bool

func (s matchSet) add(value string) {
	if key := matchKey(value); key != "" {
		s[key] = true
	}
}

func (s matchSet) intersects(other matchSet) bool {
	for key := range s {
		if other[key] {
			return true
		}
	}
	return false
}

type workHints struct {
	names, developers, dates matchSet
	source                   string
}

func hintsFor(work catalogWork, raw string) workHints {
	h := workHints{matchSet{}, matchSet{}, matchSet{}, work.Source}
	h.names.add(work.Title)
	h.names.add(work.OriginalTitle)
	// Read only persisted source fields. An incomplete upstream response
	// must not prevent matching on the original cached titles.
	var data struct {
		Name                            string
		NameCN                          string `json:"name_cn"`
		Title, AltTitle, Released, Date string
		Titles                          []struct{ Title string }
		Aliases                         []string
		Developers                      []struct{ Name string }
		Infobox                         []struct {
			Key   string
			Value json.RawMessage
		}
	}
	if json.Unmarshal([]byte(raw), &data) != nil {
		return h
	}
	for _, name := range []string{data.Name, data.NameCN, data.Title, data.AltTitle} {
		h.names.add(name)
	}
	for _, name := range data.Titles {
		h.names.add(name.Title)
	}
	for _, alias := range data.Aliases {
		h.names.add(alias)
	}
	for _, dev := range data.Developers {
		h.developers.add(dev.Name)
	}
	for _, item := range data.Infobox {
		if item.Key != "别名" && item.Key != "开发" {
			continue
		}
		for _, part := range strings.Split(bangumiInfoboxText(item.Value), " / ") {
			if item.Key == "别名" {
				h.names.add(part)
			} else {
				h.developers.add(part)
			}
		}
	}
	for _, date := range []string{data.Date, data.Released} {
		if len(date) == 10 && date[4] == '-' && date[7] == '-' {
			h.dates[date] = true
		}
	}
	return h
}

func matchReason(left, right []workHints) string {
	for _, a := range left {
		for _, b := range right {
			if a.source == b.source {
				continue
			}
			title := a.names.intersects(b.names)
			date := a.dates.intersects(b.dates)
			developer := a.developers.intersects(b.developers)
			if !title && !(date && developer) {
				continue
			}
			var reasons []string
			if title {
				reasons = append(reasons, "标题或别名匹配")
			}
			if date {
				reasons = append(reasons, "发行日期相同")
			}
			if developer {
				reasons = append(reasons, "开发商相同")
			}
			return strings.Join(reasons, "、")
		}
	}
	return ""
}

func suggestPairs(candidates []contestant, details map[int64]string) []pairing {
	hints := make([][]workHints, len(candidates))
	suggestions := []pairing{}
	for i, c := range candidates {
		sources := c.Sources
		if len(sources) == 0 {
			sources = []catalogWork{c.catalogWork}
		}
		for _, w := range sources {
			hints[i] = append(hints[i], hintsFor(w, details[w.ID]))
		}
		for j, prev := range candidates[:i] {
			if reason := matchReason(hints[i], hints[j]); reason != "" {
				suggestions = append(suggestions, pairing{Left: min(c.ID, prev.ID), Right: max(c.ID, prev.ID), Reason: reason})
			}
		}
	}
	return suggestions
}

func compareSeeds(a, b contestant) int {
	return cmp.Or(cmp.Compare(b.Nominations, a.Nominations), cmp.Compare(a.Lot, b.Lot), cmp.Compare(a.ID, b.ID))
}

func snakeGroups(candidates []contestant, count int) [][]int64 {
	if count != 2 && count != 4 {
		return nil
	}
	seeds := slices.Clone(candidates)
	slices.SortFunc(seeds, compareSeeds)
	groups := make([][]int64, count)
	for i := range groups {
		groups[i] = make([]int64, 0, (len(seeds)+count-1)/count)
	}
	for i, c := range seeds {
		index := i % count
		if (i/count)%2 == 1 {
			index = count - 1 - index
		}
		groups[index] = append(groups[index], c.ID)
	}
	return groups
}

// Each final group gets 6+6 or 3+3+3+3 works. The sums of their seed
// positions are equal (150 for two source groups and 78 for four).
func finalGroup(sources, source, position int) int {
	if sources == 2 {
		cycle := [4][2]int{{0, 2}, {1, 3}, {3, 1}, {2, 0}}
		return cycle[position%4][source]
	}
	return (source + position) % 4
}

func qualify(candidates []contestant, groups [][]int64, votes map[int64]int) ([][]standing, [][]int64) {
	if len(groups) != 2 && len(groups) != 4 {
		return nil, nil
	}
	byID := make(map[int64]contestant, len(candidates))
	seen := make(map[int64]bool, len(candidates))
	for _, c := range candidates {
		byID[c.ID] = c
	}
	quota := 48 / len(groups)
	standings := make([][]standing, len(groups))
	finals := make([][]int64, 4)
	enough := true
	for g, ids := range groups {
		if len(ids) < quota {
			enough = false
		}
		rows := make([]standing, len(ids))
		for i, id := range ids {
			if _, exists := byID[id]; !exists || seen[id] {
				return nil, nil
			}
			seen[id] = true
			rows[i] = standing{ID: id, Votes: votes[id]}
		}
		slices.SortFunc(rows, func(a, b standing) int {
			return cmp.Or(cmp.Compare(b.Votes, a.Votes), compareSeeds(byID[a.ID], byID[b.ID]))
		})
		for i := range rows {
			rows[i].Rank = i + 1
			rows[i].Qualified = i < quota
			if rows[i].Qualified {
				dest := finalGroup(len(groups), g, i)
				finals[dest] = append(finals[dest], rows[i].ID)
			}
		}
		standings[g] = rows
	}
	if len(seen) != len(candidates) {
		return nil, nil
	}
	if !enough {
		return standings, nil
	}
	return standings, finals
}

func compareScores(a, b scoreRow) int {
	return cmp.Or(cmp.Compare(b.Points, a.Points), cmp.Compare(b.S, a.S),
		cmp.Compare(b.A, a.A), cmp.Compare(b.B, a.B))
}

// Defensively ignore an entire invalid ballot, never credit a partial group.
func completeBallot(groups [][]int64, index map[int64]int) bool {
	if len(groups) != 4 || len(index) < 40 || len(index) > 48 {
		return false
	}
	seen := make(map[int64]bool, 48)
	for _, group := range groups {
		if len(group) < 10 || len(group) > 12 {
			return false
		}
		for _, id := range group {
			if _, ok := index[id]; !ok || seen[id] {
				return false
			}
			seen[id] = true
		}
	}
	return len(seen) == len(index)
}

func rankWorks(works []catalogWork, ballots [][][]int64) []scoreRow {
	index := make(map[int64]int, len(works))
	rows := make([]scoreRow, len(works))
	for i, w := range works {
		rows[i].Work = w
		index[w.ID] = i
	}
	for _, groups := range ballots {
		if !completeBallot(groups, index) {
			continue
		}
		for _, group := range groups {
			for i, id := range group {
				row := &rows[index[id]]
				switch i / 3 {
				case 0:
					row.S++
				case 1:
					row.A++
				case 2:
					row.B++
				case 3:
					row.C++
				}
				row.Points += 4 - i/3
			}
		}
	}
	// ID stabilizes display only. It cannot break a tie for the 12th place.
	slices.SortFunc(rows, func(a, b scoreRow) int {
		return cmp.Or(compareScores(a, b), cmp.Compare(a.Work.ID, b.Work.ID))
	})
	for i := range rows {
		rows[i].Rank = i + 1
		if i > 0 && compareScores(rows[i-1], rows[i]) == 0 {
			rows[i].Rank = rows[i-1].Rank
		}
	}
	return rows
}

// Replay exactly the same balanced merges as the client. A nil return
// means that we reached the next comparison before consuming a full order.
func replayComparison(ids []int64, answers *string) [][]int64 {
	if len(ids) == 1 {
		return [][]int64{ids}
	}
	mid := len(ids) / 2
	left := replayComparison(ids[:mid], answers)
	if left == nil {
		return nil
	}
	right := replayComparison(ids[mid:], answers)
	if right == nil {
		return nil
	}
	blocks := make([][]int64, 0, len(ids))
	for len(left) > 0 && len(right) > 0 {
		if len(*answers) == 0 {
			return nil
		}
		choice := (*answers)[0]
		*answers = (*answers)[1:]
		switch choice {
		case '1':
			blocks = append(blocks, left[0])
			left = left[1:]
		case '2':
			blocks = append(blocks, right[0])
			right = right[1:]
		case '3':
			blocks = append(blocks, slices.Concat(left[0], right[0]))
			left, right = left[1:], right[1:]
		}
	}
	return append(append(blocks, left...), right...)
}

// An i prefix identifies the insertion question order. Existing ballots without
// it continue to use the merge question order so saved answers keep their meaning.
func replayInsertion(ids []int64, answers *string) [][]int64 {
	blocks := [][]int64{{ids[0]}}
	for _, id := range ids[1:] {
		low, high := 0, len(blocks)
		tied := false
		for low < high {
			if len(*answers) == 0 {
				return nil
			}
			middle := (low + high) / 2
			choice := (*answers)[0]
			*answers = (*answers)[1:]
			switch choice {
			case '1':
				high = middle
			case '2':
				low = middle + 1
			case '3':
				blocks[middle] = append(blocks[middle], id)
				tied = true
			}
			if tied {
				break
			}
		}
		if !tied {
			blocks = slices.Insert(blocks, low, []int64{id})
		}
	}
	return blocks
}

func checkComparison(ids []int64, answers string, order []int64) bool {
	manual := strings.HasSuffix(answers, "!")
	answers = strings.TrimSuffix(answers, "!")
	answers, insertion := strings.CutPrefix(answers, "i")
	if len(ids) < 10 || len(ids) > 12 || len(answers) > 33 || strings.Trim(answers, "123") != "" {
		return false
	}
	seen := make(map[int64]bool, len(ids))
	for _, id := range ids {
		if id <= 0 || seen[id] {
			return false
		}
		seen[id] = true
	}
	var blocks [][]int64
	if insertion {
		blocks = replayInsertion(ids, &answers)
	} else {
		blocks = replayComparison(ids, &answers)
	}
	if answers != "" {
		return false
	}
	if len(order) == 0 {
		return !manual // valid draft, including a completed comparison awaiting tie resolution
	}
	if len(order) != len(ids) || blocks == nil {
		return false
	}
	// A manual swap still requires a complete comparison and the same group.
	if manual {
		return subsetOfGroup(ids, order)
	}
	// A voter may reorder a tied block to fill the tiers, never move a work
	// beyond a block boundary or use an ID twice.
	for _, block := range blocks {
		for _, id := range order[:len(block)] {
			if !seen[id] || !slices.Contains(block, id) {
				return false
			}
			delete(seen, id)
		}
		order = order[len(block):]
	}
	return true
}

// Broader than exact duplicate matching. Include same-catalogue editions,
// but leave decisions about sequels and fan discs to the organizer.
func appendVariantPairs(pairs []pairing, pool []contestant, details map[int64]string) []pairing {
	names := make([]matchSet, len(pool))
	for i, w := range pool {
		names[i] = matchSet{}
		names[i].add(w.Title)
		names[i].add(w.OriginalTitle)
		for _, src := range w.Sources {
			for key := range hintsFor(src, details[src.ID]).names {
				names[i][key] = true
			}
		}
		for j, other := range pool[:i] {
			left, right := min(w.ID, other.ID), max(w.ID, other.ID)
			if slices.ContainsFunc(pairs, func(p pairing) bool { return p.Left == left && p.Right == right }) {
				continue
			}
			if relatedTitles(names[i], names[j]) {
				pairs = append(pairs, pairing{Left: left, Right: right, Reason: "标题或别名相近，可能是本篇、FD、角色线或其他版本。请核对后决定是否合并。"})
			}
		}
	}
	return pairs
}
func relatedTitles(a, b matchSet) bool {
	for x := range a {
		for y := range b {
			short, long := x, y
			if len(short) > len(long) {
				short, long = long, short
			}
			if len([]rune(short)) < 3 || !strings.HasPrefix(long, short) {
				continue
			}
			tail := strings.TrimPrefix(long, short)
			if tail == "" || !unicode.IsDigit([]rune(tail)[0]) {
				return true
			}
		}
	}
	return false
}
