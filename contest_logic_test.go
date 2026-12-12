package main

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func TestSuggestPairsFromCachedSources(t *testing.T) {
	bg := catalogWork{ID: 10, Source: bangumi, Title: "白色相簿 ２"}
	vn := catalogWork{ID: 3, Source: vndb, Title: "white album-2"}
	other := catalogWork{ID: 77, Source: vndb, Title: "White Album 2 FD"}
	candidates := []contestant{{catalogWork: bg}, {catalogWork: vn}, {catalogWork: other}}
	data := map[int64]string{
		bg.ID:    `{"date":"2010-03-26","infobox":[{"key":"别名","value":[{"v":"WHITE ALBUM 2"}]},{"key":"开发","value":"Leaf"}]}`,
		vn.ID:    `{"released":"2010-03-26","developers":[{"name":"Ｌｅａｆ"}]}`,
		other.ID: "{",
	}
	pairs := suggestPairs(candidates, data)
	if len(pairs) != 1 || pairs[0].Left != 3 || pairs[0].Right != 10 || !strings.Contains(pairs[0].Reason, "开发商") || !strings.Contains(pairs[0].Reason, "发行日期") {
		t.Fatalf("unexpected hints: %#v", pairs)
	}
	data[bg.ID] = "{}"
	data[vn.ID] = `{"titles":[{"title":"白色相簿2"}]}`
	if got := suggestPairs(candidates, data); len(got) != 1 || got[0].Left != 3 {
		t.Fatalf("missed localized title: %#v", got)
	}
	data[bg.ID] = `{"date":"2010-03-26","infobox":[{"key":"开发","value":"Leaf"}]}`
	data[vn.ID] = `{"released":"2010-03-26","developers":[{"name":"Leaf"}]}`
	if got := suggestPairs(candidates, data); len(got) != 1 || got[0].Left != 3 {
		t.Fatalf("missed release and developer candidate: %#v", got)
	}
	candidates = []contestant{{catalogWork: bg, Sources: []catalogWork{bg, vn}}, {catalogWork: other}}
	if got := suggestPairs(candidates, data); len(got) != 0 {
		t.Fatalf("suggested a merged pair again or conflated FD: %#v", got)
	}
}

func contestSeeds(n int) []contestant {
	result := make([]contestant, n)
	for i := range result {
		result[i] = contestant{catalogWork: catalogWork{ID: int64(i + 1)}, Nominations: n - i, Lot: n - i}
	}
	return result
}

func TestSnakeAndFinalGroups(t *testing.T) {
	for _, count := range []int{2, 4} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			seeds := contestSeeds(100)
			slices.Reverse(seeds)
			groups := snakeGroups(seeds, count)
			if seeds[0].ID != 100 {
				t.Fatal("mutated candidates")
			}
			for g, group := range groups {
				if len(group) != 100/count || group[0] != int64(g+1) || group[1] != int64(count*2-g) {
					t.Fatalf("bad snake order: %v", groups)
				}
			}
			snapshot := snakeGroups(seeds, count)
			table, final := qualify(seeds, groups, nil)
			if !reflect.DeepEqual(snapshot, groups) || len(final) != 4 {
				t.Fatal("mutated groups or incomplete final")
			}
			type place struct{ source, rank int }
			qualified := make(map[int64]place)
			for g, rows := range table {
				for i, row := range rows {
					if row.Rank != i+1 || row.Qualified != (i < 48/count) || row.ID != groups[g][i] {
						t.Fatalf("wrong standing %+v", row)
					}
					if row.Qualified {
						qualified[row.ID] = place{g, row.Rank}
					}
				}
			}
			if len(qualified) != 48 {
				t.Fatal("wrong qualifier count")
			}
			for _, group := range final {
				totals := make([]int, count)
				sum := 0
				for _, id := range group {
					from, ok := qualified[id]
					if !ok {
						t.Fatalf("invalid or repeated finalist %d", id)
					}
					delete(qualified, id)
					totals[from.source]++
					sum += from.rank
				}
				for _, n := range totals {
					if n != 12/count {
						t.Fatalf("source imbalance: %v", totals)
					}
				}
				if sum != 6*(48/count+1) {
					t.Fatalf("seed sum %d", sum)
				}
			}
			if len(qualified) != 0 {
				t.Fatal("lost qualifiers")
			}
			groups[0][0] = groups[1][0]
			if _, invalid := qualify(seeds, groups, nil); invalid != nil {
				t.Fatal("qualified the same title twice")
			}
			short := contestSeeds(47)
			if _, final := qualify(short, snakeGroups(short, count), nil); final != nil {
				t.Fatal("qualified too few candidates")
			}
		})
	}
}

func TestQualifyCutoffUsesVotesThenNominationsThenLot(t *testing.T) {
	seeds := contestSeeds(52)
	groups := snakeGroups(seeds, 2)
	ids := groups[0]
	last, runner, outsider := ids[22], ids[23], ids[25]
	// Put 22 ahead and leave two seats. The outsider wins one on votes.
	votes := map[int64]int{outsider: 1}
	for _, id := range ids[:22] {
		votes[id] = 2
	}
	rows, _ := qualify(seeds, groups, votes)
	if rows[0][22].ID != outsider || rows[0][23].ID != last {
		t.Fatalf("votes or nominations ignored: %v", rows[0])
	}
	seeds[runner-1].Nominations = seeds[last-1].Nominations
	rows, _ = qualify(seeds, groups, votes)
	if rows[0][23].ID != runner || !rows[0][23].Qualified || rows[0][24].Qualified {
		t.Fatalf("lot ignored: %v", rows[0])
	}
}

func TestComparisonPrefixAndTieBlocks(t *testing.T) {
	ids := []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}
	// Interleave both sides until one work remains at every merge.
	longest := strings.Repeat("12112112121", 2) + "12121212121"
	mixed := []int64{2, 8, 5, 11, 1, 7, 4, 10, 3, 9, 6, 12}
	if !checkComparison(ids, longest, mixed) || checkComparison(ids, longest+"3", nil) {
		t.Fatal("failed the 33-comparison boundary")
	}
	// Each merge takes the whole left run, 4*2+2*3+6 = 20.
	straight := strings.Repeat("1", 20)
	for n := 0; n <= len(straight); n++ {
		if !checkComparison(ids, straight[:n], nil) || checkComparison(ids, straight[:n], ids) != (n == 20) {
			t.Fatalf("prefix %d", n)
		}
	}
	if checkComparison(ids, straight+"2", nil) || checkComparison(ids, "1x", nil) || checkComparison(ids, "4", nil) || checkComparison(ids, straight, ids[:11]) {
		t.Fatal("accepted invalid answer stream or order")
	}
	reversed := slices.Clone(ids)
	slices.Reverse(reversed)
	if !checkComparison(ids, strings.Repeat("2", 24), reversed) || checkComparison(ids, straight, reversed) {
		t.Fatal("bad strictly ordered result")
	}
	ties := strings.Repeat("3", 11)
	if !checkComparison(ids, ties, reversed) || checkComparison(ids, ties+"3", nil) {
		t.Fatal("bad all-tied result")
	}
	// Each half becomes one tied block. The final answer puts the first six above the last six.
	half := strings.Repeat("3", 10) + "1"
	order := []int64{6, 5, 4, 3, 2, 1, 12, 11, 10, 9, 8, 7}
	if !checkComparison(ids, half, order) {
		t.Fatal("rejected valid tie adjustment")
	}
	order[5], order[6] = order[6], order[5]
	if checkComparison(ids, half, order) {
		t.Fatal("allowed moving a title across a strict preference")
	}
	order[5] = order[4]
	if checkComparison(ids, ties, order) || checkComparison(order, "", nil) {
		t.Fatal("accepted duplicate ID")
	}
	if !slices.Equal(ids, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}) {
		t.Fatal("mutated group")
	}
}

func TestRankingCompleteBallotsAndTies(t *testing.T) {
	works := make([]catalogWork, 48)
	ballot := make([][]int64, 4)
	for i := range works {
		works[i].ID = int64(i + 1)
		ballot[i/12] = append(ballot[i/12], works[i].ID)
	}
	bad := slices.Clone(ballot)
	bad[3] = bad[0]
	rows := rankWorks(works, [][][]int64{ballot, ballot, bad, ballot[:3]})
	sum := 0
	for i, row := range rows {
		if row.Rank != 1+12*(i/12) || row.Points != 8-2*(i/12) || row.S+row.A+row.B+row.C != 2 {
			t.Fatalf("bad row: %#v", row)
		}
		sum += row.Points
	}
	if sum != 240 {
		t.Fatalf("bad total: %d", sum)
	}
	// Split one S slot between two works, creating a genuine tie at rank 12.
	swapped := slices.Clone(ballot)
	swapped[0] = slices.Clone(ballot[0])
	swapped[0][2], swapped[0][3] = swapped[0][3], swapped[0][2]
	rows = rankWorks(works, [][][]int64{ballot, swapped})
	if rows[11].Rank != 12 || rows[12].Rank != 12 || rows[13].Rank != 14 {
		t.Fatalf("rank 12 ties: %v", rows[11:14])
	}
	// An S and a B outrank two As with the same point total.
	swapped[0] = slices.Clone(ballot[0])
	swapped[0][2], swapped[0][6] = swapped[0][6], swapped[0][2]
	rows = rankWorks(works, [][][]int64{ballot, swapped})
	if rows[11].Points != 6 || rows[11].S != 1 || rows[13].Points != 6 || rows[13].S != 0 || rows[11].Rank >= rows[13].Rank {
		t.Fatalf("S tie-breaker: %v", rows[11:14])
	}
}

func TestInsertionComparison(t *testing.T) {
	ids := []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}
	if !checkComparison(ids, "i12", nil) || checkComparison(ids, "i12", ids) {
		t.Fatal("unfinished insertion should only be accepted as a draft")
	}
	ties := "i" + strings.Repeat("3", 11)
	if !checkComparison(ids, ties, ids) || checkComparison(ids, ties+"1", nil) {
		t.Fatal("insertion ties should accept a complete ballot and reject extra answers")
	}
	// Taking the right card every time appends each new work after the placed works.
	if !checkComparison(ids, "i"+strings.Repeat("2", 25), ids) {
		t.Fatal("insertion should accept a fully compared ascending ballot")
	}
}
