<script setup lang="ts">
import type { ScheduleCalendar } from '../../composables/useScheduleCalendar';
import type { WeekTimeline, TimelineEvent } from '../../composables/useWeekTimeline';
import type { WeekPointer } from '../../composables/useWeekPointer';
import type { ScheduleNavigation } from '../../composables/useScheduleNavigation';
import type { useScheduleCursor } from '../../composables/useScheduleCursor';
import { weekDragEdgeWidth } from '../../composables/useWeekDragPaging';
import { ChevronLeft, ChevronRight } from 'lucide-vue-next';
import { scheduleClock as clock } from '../../../shared/schedule';
import { useLibrary } from '../../stores/library';
import ScheduleTimeCursor from '../ScheduleTimeCursor.vue';
const props = defineProps<{
  calendar: ScheduleCalendar;
  projection: WeekTimeline;
  pointer: WeekPointer;
  navigation: ScheduleNavigation;
  cursorState: ReturnType<typeof useScheduleCursor>;
}>();
const emit = defineEmits<{
  band: [day: string, section: 'allDay' | 'deadlines'];
  create: [day: string];
  edit: [event: TimelineEvent];
}>();
const { term, selectedDay, previewWeekDay, undatedWeek, selectDay } = props.calendar;
const { weekPages, grid, timelineBody, restBands, timeline } = props.projection;
const {
  drag,
  pagingEdge,
  creation,
  chosen,
  fixedEditing,
  clearDrag,
  lostCapture,
  clearCanvasSelection,
  chooseEvent,
  eventStyle,
  resizeStyle,
  startCreation,
  startDrag,
  timeKey,
  targetConflicts,
} = props.pointer;
const { capturingWeek } = props.navigation;
const { settings: cursor, reading: cursorTime, today } = props.cursorState;
const store = useLibrary();
</script>

<template>
  <div
    class="timetable-scroll timeline-canvas"
    :ref="projection.scroll"
    @scroll="clearDrag"
    @lostpointercapture="lostCapture"
  >
    <div
      class="week-viewport"
      :class="{ 'capturing-week': capturingWeek }"
      @pointerdown="clearCanvasSelection"
    >
      <div :ref="navigation.weekStrip" class="week-strip">
        <div
          v-for="page in weekPages"
          :key="page.offset"
          :class="[
            page.offset === 0 ? 'timeline-board' : 'timeline-ghost-board',
            { 'is-dragging': drag?.active, 'week-neighbor': page.offset !== 0 },
          ]"
          :inert="page.offset !== 0"
          :aria-hidden="page.offset !== 0 ? true : undefined"
          :style="{ left: page.offset * 100 + '%' }"
        >
          <div class="timeline-header">
            <span class="timeline-label" title="按北京时间显示"
              ><span>时间</span><span>节次</span></span
            >
            <div
              v-for="day in page.days"
              :key="day.weekday"
              class="weekday-heading"
              :class="{ selected: day.key === selectedDay, today: day.key === today }"
              @click.self="day.key && selectDay(day.key)"
            >
              <button
                :aria-label="'选择日期 ' + day.key"
                :aria-pressed="day.key === selectedDay"
                :disabled="day.day === undefined"
                @click="selectDay(day.key)"
              >
                <strong>{{ day.weekday }}</strong
                ><i v-if="day.key === today" class="today-dot" />
              </button>
              <div class="weekday-date" v-if="day.key">
                <button :aria-label="'选择 ' + day.key" @click="selectDay(day.key)">
                  {{ Number(day.key.slice(5, 7)) }}/{{ Number(day.key.slice(8)) }}
                </button>
                <button
                  v-for="band in ['allDay', 'deadlines'] as const"
                  :key="band"
                  v-show="
                    day.untimed.some((p) =>
                      band === 'deadlines' ? p.isDeadline : p.isAllDay && !p.isDeadline,
                    )
                  "
                  class="weekday-marker-button"
                  :class="{ deadline: band === 'deadlines' }"
                  :aria-label="`${day.key} ${band === 'deadlines' ? 'DDL' : '全天安排'}，查看日程`"
                  :title="
                    day.untimed
                      .filter((p) =>
                        band === 'deadlines' ? p.isDeadline : p.isAllDay && !p.isDeadline,
                      )
                      .map((p) => p.task.title)
                      .join('、')
                  "
                  @click="emit('band', day.key, band)"
                >
                  <i />
                </button>
              </div>
            </div>
          </div>
          <div
            class="timeline-body"
            :ref="
              (el) => {
                if (page.offset === 0) timelineBody = el as HTMLElement | undefined;
              }
            "
          >
            <div class="timeline-axis">
              <span
                v-if="(timeline.times[0]?.startMinute ?? 0) > 0"
                class="axis-break"
                :style="{
                  top: '0px',
                  height: timeline.y(timeline.times[0]?.startMinute ?? 0) + 'px',
                }"
                >早间</span
              >
              <span
                v-if="(timeline.times.at(-1)?.endMinute ?? 1440) < 1440"
                class="axis-break"
                :style="{
                  top: timeline.y(timeline.times.at(-1)?.endMinute ?? 1440) + 'px',
                  height:
                    timeline.height - timeline.y(timeline.times.at(-1)?.endMinute ?? 1440) + 'px',
                }"
                >夜间</span
              >
              <template v-for="s in timeline.times" :key="s.section">
                <span class="axis-time" :style="{ top: timeline.y(s.startMinute) + 'px' }">{{
                  !term || term.sectionTimes.some((t) => t.section === s.section)
                    ? clock(s.startMinute)
                    : ''
                }}</span>
                <span
                  class="axis-section"
                  :style="{
                    top: timeline.y(s.startMinute) + 'px',
                    height: timeline.y(s.endMinute) - timeline.y(s.startMinute) + 'px',
                  }"
                  >{{ s.section }}</span
                >
              </template>
              <span
                v-if="timeline.lunch"
                class="axis-break"
                :style="{
                  top: timeline.y(timeline.lunch.start) + 'px',
                  height: timeline.y(timeline.lunch.end) - timeline.y(timeline.lunch.start) + 'px',
                }"
                >午休</span
              >
            </div>
            <div
              :ref="
                (el) => {
                  if (page.offset === 0) grid = el as HTMLElement | undefined;
                }
              "
              class="timeline-grid"
              :style="{ height: timeline.height + 'px' }"
            >
              <div
                v-for="day in page.days"
                :key="day.weekday"
                :class="[
                  page.offset === 0 ? 'timeline-day' : 'timeline-ghost-day',
                  {
                    outside: day.day === undefined && !undatedWeek,
                    selected: day.key === selectedDay,
                    today: day.key === today,
                  },
                ]"
                :data-day="day.key"
                :tabindex="undatedWeek ? -1 : 0"
                role="group"
                :aria-label="
                  undatedWeek
                    ? day.weekday + '未关联日期课程'
                    : day.key + ' 时间网格，拖动空白处新建安排'
                "
                @pointerdown="startCreation($event, day.key)"
                @keydown.enter.self.prevent="!undatedWeek && emit('create', day.key)"
              >
                <div
                  v-for="band in restBands"
                  :key="band.start"
                  class="timeline-rest-band"
                  :style="{
                    top: timeline.y(band.start) + 'px',
                    height: timeline.y(band.end) - timeline.y(band.start) + 'px',
                  }"
                />
                <div
                  v-if="creation?.day === day.key && creation.active && creation.range"
                  class="creation-preview"
                  :style="{
                    top: timeline.y(creation.range.start) + 'px',
                    height:
                      Math.max(
                        16,
                        timeline.y(creation.range.end) - timeline.y(creation.range.start),
                      ) + 'px',
                  }"
                >
                  空 · {{ clock(creation.range.start) }}–{{ clock(creation.range.end) }}
                </div>
                <div
                  v-for="minute in timeline.gridMinutes"
                  :key="minute"
                  class="timeline-rule"
                  :style="{ top: timeline.y(minute) + 'px' }"
                  :data-minute="minute"
                />
                <ScheduleTimeCursor
                  v-if="cursorTime.day === day.key && day.day !== undefined"
                  class="week-time-cursor"
                  :settings="cursor"
                  :label="cursorTime.label"
                  :style="{ top: timeline.y(cursorTime.minute) - 12 + 'px' }"
                />
                <template v-for="item in day.events" :key="item.id">
                  <button
                    :class="[
                      page.offset === 0 ? 'timeline-event' : 'timeline-ghost-event',
                      {
                        'compact-card': item.height < 24,
                        completed: item.completed,
                        selected: page.offset === 0 && chosen?.id === item.id,
                        locked: item.clipped || (item.fixed && !fixedEditing),
                        dragging: drag?.active && drag.edge === 'move' && drag.event.id === item.id,
                      },
                    ]"
                    :style="eventStyle(item)"
                    :data-event-id="item.id"
                    :data-kind="item.course || item.virtualMeetingID ? 'course' : 'plan'"
                    :data-start="item.range.start"
                    :data-end="item.range.end"
                    :data-lane="item.lane"
                    :data-lanes="item.laneCount"
                    :disabled="!!store.busy"
                    :aria-label="
                      item.virtualMeetingID
                        ? '查看未关联日期课程 ' + item.title
                        : item.title + '，' + clock(item.range.start) + '–' + clock(item.range.end)
                    "
                    :title="
                      item.title +
                      ' · ' +
                      clock(item.range.start) +
                      '–' +
                      clock(item.range.end) +
                      ' · ' +
                      item.location +
                      (item.clipped
                        ? ' · 跨天安排，请双击编辑完整时间'
                        : item.fixed && !fixedEditing
                          ? ' · 开启编辑固定课程与计划后可拖动'
                          : item.plan
                            ? ' · 拖动调整本次时间，停在左右边缘可翻周'
                            : ' · 拖动调整本次时间')
                    "
                    @pointerdown="startDrag($event, item)"
                    @click="chooseEvent(item)"
                    @keydown="timeKey($event, item)"
                    @dblclick="emit('edit', item)"
                  >
                    <strong v-if="item.height >= 12">{{ item.title }}</strong
                    ><small v-if="item.height >= 48" class="card-detail"
                      ><span v-if="!item.location" class="card-time"
                        >{{ clock(item.range.start) }}–{{ clock(item.range.end) }}</span
                      ><span v-if="item.location" class="card-location">{{
                        item.location
                      }}</span></small
                    >
                  </button>
                  <template
                    v-if="
                      page.offset === 0 &&
                      chosen?.id === item.id &&
                      !item.clipped &&
                      (!item.fixed || fixedEditing) &&
                      item.height >= 12
                    "
                  >
                    <button
                      v-for="edge in ['start', 'end'] as const"
                      :key="edge"
                      class="timeline-resize"
                      :disabled="!!store.busy"
                      :class="edge"
                      :style="resizeStyle(item, edge)"
                      :aria-label="
                        (edge === 'start' ? '调整开始边界 ' : '调整结束边界 ') + item.title
                      "
                      :title="
                        (edge === 'start' ? '调整开始' : '调整结束') + '；方向键或 +/- 微调 1 分钟'
                      "
                      @pointerdown.stop="startDrag($event, item, edge)"
                      @keydown="timeKey($event, item, edge)"
                    >
                      <span />
                    </button>
                  </template>
                </template>
              </div>
              <div
                v-if="page.offset === 0 && drag?.active && drag.edge === 'move'"
                class="timeline-drag-preview"
                :class="{ completed: drag.event.completed }"
                aria-hidden="true"
                :style="{
                  '--event-color': drag.event.color,
                  left: drag.source.left + drag.translation.x + 'px',
                  top: drag.source.top + drag.translation.y + 'px',
                  width: drag.source.width + 'px',
                  height: drag.source.height + 'px',
                }"
              >
                <strong>{{ drag.event.title }}</strong
                ><small v-if="!previewWeekDay">{{
                  drag.event.location ||
                  `${clock(drag.event.range.start)}–${clock(drag.event.range.end)}`
                }}</small>
              </div>
              <div
                v-if="page.offset === 0 && drag?.active && drag.target"
                class="timeline-drop"
                :data-day="page.days[drag.target.dayIndex].key"
                :class="{ conflict: targetConflicts.length }"
                :style="{
                  left: (drag.target.dayIndex * 100) / 7 + '%',
                  width: 100 / 7 + '%',
                  top: timeline.rect(drag.target.range).top + 'px',
                  height: timeline.rect(drag.target.range).height + 'px',
                }"
                aria-label="拖动目标"
              >
                <strong v-if="!previewWeekDay"
                  >{{ clock(drag.target.range.start) }}–{{ clock(drag.target.range.end) }}</strong
                ><span v-if="targetConflicts.length"
                  >与 {{ targetConflicts.length }} 项重叠，保留并列</span
                >
              </div>
              <span
                v-if="page.offset === 0 && previewWeekDay && drag?.target"
                class="week-drop-label"
                :class="{ 'align-end': drag.target.dayIndex > 3 }"
                :style="{
                  gridColumn: `${drag.target.dayIndex + 1} / span 1`,
                  top: Math.max(2, timeline.y(drag.target.range.start) - 24) + 'px',
                }"
                >{{ page.days[drag.target.dayIndex].key.slice(5).replace('-', '/') }} ·
                {{ clock(drag.target.range.start) }}–{{ clock(drag.target.range.end) }}</span
              >
              <template
                v-if="page.offset === 0 && drag?.active && drag.edge === 'move' && drag.event.plan"
              >
                <div
                  v-for="step in [-1, 1] as const"
                  :key="step"
                  class="week-drag-edge"
                  :class="{ previous: step === -1, active: pagingEdge === step }"
                  :style="{ width: weekDragEdgeWidth + 'px' }"
                  aria-hidden="true"
                >
                  <ChevronLeft v-if="step === -1" :size="16" /><ChevronRight v-else :size="16" />
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped src="./schedule-week-grid.css"></style>
