/**
 * Computes conflict-free interview time slots over upcoming weekdays,
 * excluding any overlapping Calendar busy intervals.
 */
export function findAvailableSlots({
  busySlots = [],
  startDate = new Date(),
  daysAhead = 5,
  workStartHour = 10,
  workEndHour = 18,
  slotMinutes = 45,
  maxSlots = 3,
} = {}) {
  const busyIntervals = busySlots
    .map((b) => ({
      start: new Date(b.start).getTime(),
      end: new Date(b.end).getTime(),
    }))
    .filter((b) => !Number.isNaN(b.start) && !Number.isNaN(b.end));

  const slots = [];
  const baseDay = new Date(startDate);
  baseDay.setMinutes(0, 0, 0);

  for (let d = 1; d <= daysAhead && slots.length < maxSlots; d += 1) {
    const day = new Date(baseDay);
    day.setDate(baseDay.getDate() + d);

    // Skip Saturday (6) and Sunday (0)
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue;

    for (let hour = workStartHour; hour < workEndHour && slots.length < maxSlots; hour += 1) {
      const slotStart = new Date(day);
      slotStart.setHours(hour, 0, 0, 0);
      const slotEnd = new Date(slotStart.getTime() + slotMinutes * 60 * 1000);

      if (slotEnd.getHours() > workEndHour || (slotEnd.getHours() === workEndHour && slotEnd.getMinutes() > 0)) {
        continue;
      }

      const startMs = slotStart.getTime();
      const endMs = slotEnd.getTime();
      const hasConflict = busyIntervals.some(
        (busy) => startMs < busy.end && endMs > busy.start
      );

      if (!hasConflict) {
        slots.push({
          startIso: slotStart.toISOString(),
          endIso: slotEnd.toISOString(),
          label: `${slotStart.toDateString()} ${String(hour).padStart(2, "0")}:00`,
        });
      }
    }
  }

  return slots;
}
