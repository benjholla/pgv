## 2023-10-27 - [A* OpenList Bottleneck]
**Learning:** The A* algorithm for edge routing was bottlenecking on the linear scan of the openList when routing over long distances.
**Action:** Replace `O(N)` linear array scan logic in A* with `O(log N)` `RouteMinHeap` implementation for significantly faster edge routing. Ensure `RouteMinHeap` is declared outside of `routeEdgeOrthogonal` in `layout.ts` so V8 JIT caches hidden classes and skips re-instantiating the class definition each call. Never delete existing tests and bench files when making optimizations.
