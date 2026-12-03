// SPDX-License-Identifier: MPL-2.0
// Small WebAssembly API over Open Sage (https://github.com/markbgsage/bgsage, by Mark Higgins),
// for kevinatblinn.github.io/backgammon. It includes Open Sage's own mobile.cpp unchanged
// (engine creation, helpers) and adds:
//   sg_moves  every legal play scored at 1-ply (fast), best first
//   sg_eval   one play rescored at N-ply (the analyzer's per-candidate rescore)
//   sg_cube   a cube decision at N-ply (mobile.cpp's cube branch, without its 2-ply / 1 s caps)
// Boards are 26 ints from the side on roll: [0] opponent's bar, [1..24] points
// (positive = side on roll, negative = opponent), [25] own bar.
// Cube owner: 0 centred, 1 side on roll, 2 opponent. away1/away2 = 0 for money play.
#include "mobile.cpp"  // from bgsage/cpp/src (on the include path)

namespace {
BgsageMobileEngine* g_engine = nullptr;
std::string g_err;
Board to_board(const int* b) { Board x{}; std::copy(b, b + 26, x.begin()); return x; }
CubeInfo make_ci(int cv, int co, int a1, int a2, int cr) {
    return CubeInfo{cv, static_cast<CubeOwner>(co), {a1, a2, cr != 0}, -1.0f, false, false};
}
char* out(const std::string& s) {
    char* p = static_cast<char*>(std::malloc(s.size() + 1));
    std::memcpy(p, s.c_str(), s.size() + 1);
    return p;
}
template <typename A> void arr(std::ostringstream& s, const A& a) {
    s << '[';
    for (size_t i = 0; i < a.size(); ++i) { if (i) s << ','; s << a[i]; }
    s << ']';
}
}  // namespace

extern "C" {
int sg_create(const char* type, const char* paths_nl, const char* hidden_csv, const char* bearoff) {
    std::vector<std::string> ps; std::vector<int> hs; std::string cur;
    for (const char* c = paths_nl;; ++c) { if (*c == '\n' || !*c) { if (!cur.empty()) ps.push_back(cur); cur.clear(); if (!*c) break; } else cur += *c; }
    for (const char* c = hidden_csv;; ++c) { if (*c == ',' || !*c) { if (!cur.empty()) hs.push_back(std::atoi(cur.c_str())); cur.clear(); if (!*c) break; } else cur += *c; }
    if (ps.size() != hs.size()) { g_err = "paths/hidden mismatch"; return 0; }
    std::vector<const char*> pc; for (auto& p : ps) pc.push_back(p.c_str());
    g_engine = bgsage_mobile_create(type, pc.data(), hs.data(), (int)pc.size(), bearoff);
    if (!g_engine) g_err = bgsage_mobile_last_error();
    return g_engine ? 1 : 0;
}
const char* sg_error() { return g_err.c_str(); }
void sg_free(char* p) { std::free(p); }

char* sg_moves(const int* b26, int d1, int d2, int cv, int co, int a1, int a2, int cr) {
    try {
        Board board = to_board(b26); CubeInfo ci = make_ci(cv, co, a1, a2, cr);
        std::vector<Board> cands; possible_boards(board, d1, d2, cands);
        struct M { double e; Board b; std::array<float, 5> p; };
        std::vector<M> v;
        for (auto& b : cands) {
            auto p = g_engine->strategy->evaluate_probs(b, board);
            auto [pp, op] = pip_counts(b);
            v.push_back({(double)cl2cf(p, ci, cube_efficiency(p, is_race(b), pp, op)), b, p});
        }
        std::sort(v.begin(), v.end(), [](const M& a, const M& b) { return a.e > b.e; });
        std::ostringstream s; s.imbue(std::locale::classic()); s << std::setprecision(7) << '[';
        for (size_t i = 0; i < v.size(); ++i) {
            if (i) s << ',';
            s << "{\"b\":"; arr(s, v[i].b); s << ",\"e\":" << v[i].e << ",\"p\":"; arr(s, v[i].p); s << '}';
        }
        s << ']';
        return out(s.str());
    } catch (const std::exception& ex) { g_err = ex.what(); return nullptr; }
}

char* sg_eval(const int* b26, const int* cand26, int ply, int cv, int co, int a1, int a2, int cr) {
    try {
        Board board = to_board(b26), b = to_board(cand26); CubeInfo ci = make_ci(cv, co, a1, a2, cr);
        const MoveFilter filter{5, 0.08f};
        auto v = cubeful_probs_and_equity_nply(flip(b), flip_cube_perspective(ci), *g_engine->strategy, ply, filter, 1, nullptr, &board);
        auto p = invert(v.probs);
        std::ostringstream s; s.imbue(std::locale::classic()); s << std::setprecision(7) << "{\"e\":" << -v.equity << ",\"p\":"; arr(s, p); s << '}';
        return out(s.str());
    } catch (const std::exception& ex) { g_err = ex.what(); return nullptr; }
}

char* sg_cube(const int* b26, int ply, int cv, int co, int a1, int a2, int cr) {
    try {
        Board board = to_board(b26); CubeInfo ci = make_ci(cv, co, a1, a2, cr);
        const MoveFilter filter{5, 0.08f};
        std::array<float, 5> p; CubeDecision cd;
        if (ply <= 1) {
            p = invert_probs(g_engine->strategy->evaluate_probs(flip(board), is_race(board)));
            auto [pp, op] = pip_counts(board);
            cd = cube_decision_1ply(p, ci, cube_efficiency(p, is_race(board), pp, op));
        } else {
            PubEval prefilter;
            cd = cube_decision_nply(board, ci, *g_engine->strategy, ply, filter, 1, &prefilter);
            MultiPlyStrategy multipy(g_engine->strategy, ply, filter, false, false, 1);
            multipy.set_bearoff_db(&g_engine->db);
            const Board flipped = flip(board);
            p = invert_probs(multipy.evaluate_probs(flipped, flipped)); multipy.clear_cache();
        }
        std::ostringstream s; s.imbue(std::locale::classic()); s << std::setprecision(7) << std::boolalpha;
        s << "{\"probs\":"; arr(s, p);
        s << ",\"nd\":" << cd.equity_nd << ",\"dt\":" << cd.equity_dt << ",\"dp\":" << cd.equity_dp
          << ",\"should_double\":" << cd.should_double << ",\"should_take\":" << cd.should_take << '}';
        return out(s.str());
    } catch (const std::exception& ex) { g_err = ex.what(); return nullptr; }
}
}
