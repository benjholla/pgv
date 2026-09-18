# Quality Discoveries (Nervous Persona)

* Discovered that the boundary behavior of `applyGraphDiff` replacing an entity (i.e. removing and adding it in the same diff) was undocumented and untested behavior despite being mathematically possible.
* Added `test/model/apply-graph-diff-replacement.test.ts` to strictly assert the conceptual replacement edge case for both nodes and edges where their attributes are modified.
* Ensuring the tests validate the correct behavior without accessing or depending on the internal model logic.
* When modifying existing tests, especially those marked as 'KNOWN BUG', do not change test input parameters solely to force the test to pass if it masks an underlying logic failure; tests must accurately reflect and assert expected observable behavior boundaries.
