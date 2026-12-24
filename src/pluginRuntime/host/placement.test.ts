import { pickSlot, SLOT_COUNT } from './placement';
import vectors from './placementCases.json';

test.each(vectors.cases)('$name', ({ occupancy, playing, slot }) => {
    expect(occupancy).toHaveLength(SLOT_COUNT);
    expect(pickSlot(occupancy, playing)).toBe(slot);
});
