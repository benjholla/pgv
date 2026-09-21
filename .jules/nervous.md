# Quality Discoveries (Nervous Persona)

* Discovered that the boundary behavior of `applyGraphDiff` replacing an entity (i.e. removing and adding it in the same diff) was undocumented and untested behavior despite being mathematically possible.
* Added `test/model/apply-graph-diff-replacement.test.ts` to strictly assert the conceptual replacement edge case for both nodes and edges where their attributes are modified.
* Ensuring the tests validate the correct behavior without accessing or depending on the internal model logic.
When updating routing tests with `segmentsOverlap`, account for expected shared trunks by checking if the start of overlapping segments strictly equal the source coordinate (e.g., `pathA[0].x`). Hardcoded coordinates are a bad practice that break the abstraction.
