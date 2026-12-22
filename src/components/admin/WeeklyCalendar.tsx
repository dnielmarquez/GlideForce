'use client';

import { Fragment, useState } from 'react';
import type { GFClass } from '@/lib/admin/types';
import { CLASS_COLORS, DAYS_OF_WEEK } from '@/lib/admin/constants';
import { getClassesForDayHour, formatHour, formatClassTime } from '@/lib/admin/utils';
import { useAdmin } from '@/lib/admin/AdminContext';

const ALL_HOURS = Array.from({ length: 16 }, (_, i) => i + 6); // 6am – 9pm
const isRegularHour = (h: number) => (h >= 6 && h < 10) || (h >= 17 && h <= 20); // 6am-9am & 5pm-8pm

interface WeeklyCalendarProps {
  weekStart: Date;
  classes: GFClass[];
  onCellClick: (date: Date, hour: number) => void;
  onEventClick: (cls: GFClass, e: React.MouseEvent) => void;
}

export default function WeeklyCalendar({ weekStart, classes, onCellClick, onEventClick }: WeeklyCalendarProps) {
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const { instructors } = useAdmin();
  const [showAllHours, setShowAllHours] = useState(false);

  // Off-hours (10am-4pm, 9pm) are hidden by default, but any hour that has a class
  // this week is always shown, and the admin can reveal every hour to schedule there.
  const weekDates = new Set(days.map((d) => d.toISOString().split('T')[0]));
  const hoursWithClasses = new Set(
    classes.filter((c) => weekDates.has(c.date)).map((c) => parseInt(c.time.split(':')[0], 10))
  );
  const hours = ALL_HOURS.filter((h) => showAllHours || isRegularHour(h) || hoursWithClasses.has(h));
  const hiddenCount = ALL_HOURS.length - hours.length;

  return (
    <div className="cal-grid-wrap">
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '6px 10px' }}>
        <button
          type="button"
          onClick={() => setShowAllHours((v) => !v)}
          className="btn-secondary"
          style={{ padding: '5px 12px', fontSize: 12, margin: 0 }}
        >
          {showAllHours ? 'Ocultar horas sin clases' : `Mostrar todas las horas${hiddenCount > 0 ? ` (+${hiddenCount})` : ''}`}
        </button>
      </div>

      {/* Day headers */}
      <div className="cal-day-headers">
        <div className="cal-day-header" />
        {days.map((d, i) => {
          const isToday = d.toDateString() === today.toDateString();
          return (
            <div key={i} className={`cal-day-header${isToday ? ' today' : ''}`}>
              {DAYS_OF_WEEK[d.getDay()]}
              <span className="day-num" style={isToday ? { display: 'flex', alignItems: 'center', justifyContent: 'center' } : {}}>
                {d.getDate()}
              </span>
            </div>
          );
        })}
      </div>

      {/* Time grid */}
      <div className="cal-body">
        {hours.map((hour) => (
          <Fragment key={`hour-row-${hour}`}>
            <div className="cal-time-slot">{formatHour(hour)}</div>
            {days.map((d, di) => {
              const dayClasses = getClassesForDayHour(classes, d, hour);
              return (
                <div key={`${hour}-${di}`} className="cal-cell" onClick={() => onCellClick(d, hour)}>
                  {dayClasses.map((cls) => {
                    const classStart = new Date(`${cls.date}T${cls.time.substring(0, 5)}:00-05:00`);
                    const isPast = classStart.getTime() < Date.now();
                    const colorObj = isPast ? {
                      bg: '#F5F5F4',
                      text: '#78716C',
                      border: '#A8A29E',
                      hex: '#A8A29E'
                    } : (CLASS_COLORS.find((c) => c.key === cls.color) ?? CLASS_COLORS[0]);

                    const heightPx = Math.max(56, (cls.duration / 60) * 64 - 6);
                    const instr = instructors.find((i) => i.id === cls.instructor);
                    return (
                      <div
                        key={cls.id}
                        className="class-event"
                        style={{
                          background: colorObj.bg,
                          color: colorObj.text,
                          borderLeft: `3px solid ${colorObj.hex}`,
                          height: heightPx,
                        }}
                        onClick={(e) => { e.stopPropagation(); onEventClick(cls, e); }}
                      >
                        <div className="class-event-title">{cls.title}</div>
                        <div className="class-event-time">{formatClassTime(cls.time)} · {cls.duration}m</div>
                        {instr && <div className="class-event-instr">{instr.name.split(' ')[0]}</div>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
