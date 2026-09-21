# Quality Discoveries (Nervous Persona)

* Discovered that the boundary behavior of `applyGraphDiff` replacing an entity (i.e. removing and adding it in the same diff) was undocumented and untested behavior despite being mathematically possible.
* Added `test/model/apply-graph-diff-replacement.test.ts` to strictly assert the conceptual replacement edge case for both nodes and edges where their attributes are modified.
* Ensuring the tests validate the correct behavior without accessing or depending on the internal model logic.
>> When testing edge routing behavior, such as horizontal non-overlap properties, it is crucial to recognize that "shared vertical source trunks" (staggering segments where paths exit a common parent) are an intended design feature. Overlap check logic in tests must ignore intersections where segments reside entirely within the bounding area of these shared trunks (e.g., negative Y coordinate bounds relative to the layout root).
