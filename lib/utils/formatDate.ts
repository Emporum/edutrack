import { format } from "date-fns";
import { calendarDateToLocalNoon } from "@/lib/utils/teachingCalendar";

/** Display a teaching-calendar date ("YYYY-MM-DD") as e.g. "Nov 8", without any timezone shift. */
export function formatCalendarDate(date: string, pattern = "MMM d"): string {
  return format(calendarDateToLocalNoon(date), pattern);
}
