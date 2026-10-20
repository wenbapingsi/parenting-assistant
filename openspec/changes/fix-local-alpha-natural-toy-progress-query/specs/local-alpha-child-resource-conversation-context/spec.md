## ADDED Requirements

### Requirement: Natural toy-progress questions SHALL reach recent family observations

The local Alpha SHALL recognize ordinary Chinese questions that explicitly ask how the child has been
playing with toys, including bounded `玩的/玩得怎么样、怎样、如何、好不好` wording and the equivalent
`玩玩具怎么样/怎样` construction. When such a question also carries a recent-time signal and does not name
or bind one exact resource, the system SHALL use the existing `recent` toy selector with empty search
terms. It SHALL keep gameplay instructions, product opinions, market questions, writes, recommendations,
health questions, and other unrelated consultations outside this family-history read boundary.

#### Scenario: Parent uses 的 instead of 得 in a recent progress question

- **WHEN** an active member asks “小蛮最近玩具玩的怎么样”
- **THEN** the request is classified as `toy_progress` with toy scope and `recent` selection
- **AND** the bounded recent play events for active toys are eligible for generation context and exact
  turn provenance

#### Scenario: Parent uses 怎样 as the evaluation wording

- **WHEN** an active member asks “小蛮最近玩具玩的怎样”
- **THEN** the request is classified as `toy_progress` with toy scope and `recent` selection
- **AND** the bounded recent play events for active toys are eligible for generation context and exact
  turn provenance

#### Scenario: Parent asks how to play with a toy

- **WHEN** a member asks “这个玩具是怎么玩的” without asking about the child's recorded progress
- **THEN** the system does not read the family toy repository
- **AND** no child-resource provenance is attached to the turn

#### Scenario: Unrelated toy market question uses generic evaluation wording

- **WHEN** a member asks “最近玩具市场怎么样”
- **THEN** the request is not classified as a child toy-progress request
- **AND** existing household play events are not disclosed to a provider
