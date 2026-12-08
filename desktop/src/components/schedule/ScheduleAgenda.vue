<script setup lang="ts">
import type { ScheduleCalendar } from '../../composables/useScheduleCalendar';
import type { useScheduleCursor } from '../../composables/useScheduleCursor';
import { useLibrary } from '../../stores/library';
import { useWorkspaceUI } from '../../stores/workspace-ui';
import { computed, nextTick, ref, watch } from 'vue';
import { dateMs } from '../../../shared/model';
import type { ScheduleEvent } from '../../../shared/schedule';
import ScheduleEventRows from '../ScheduleEventRows.vue';
import ScheduleTimeCursor from '../ScheduleTimeCursor.vue';
const props = defineProps<{
  calendar: ScheduleCalendar;
  cursorState: ReturnType<typeof useScheduleCursor>;
}>();
const emit = defineEmits<{
  open: [event: ScheduleEvent];
  status: [event: ScheduleEvent, action: 'complete' | 'reopen' | 'cancel'];
}>();
const { selectedEvents, selectedLabel } = props.calendar;
const { settings: cursor, reading: cursorTime } = props.cursorState;
const store = useLibrary();
const ui = useWorkspaceUI();
const dayShowsCursor = computed(
  () => cursor.value.style !== 'hidden' && cursorTime.value.day === ui.day,
);
const daySections = [
  { id: 'allDay', title: '全天计划' },
  { id: 'deadlines', title: '当天截止' },
  { id: 'timed', title: '时间安排' },
] as const;
const agendaScroll = ref<HTMLElement>();
watch(
  () => ui.day,
  async () => {
    await nextTick();
    agendaScroll.value?.scrollTo({ top: 0 });
  },
);
function revealSection(section: 'allDay' | 'deadlines') {
  agendaScroll.value
    ?.querySelector<HTMLElement>(`[data-section="${section}"]`)
    ?.scrollIntoView({ block: 'start', behavior: 'instant' });
}
defineExpose({ revealSection });
</script>

<template>
  <div ref="agendaScroll" class="schedule-day-view">
    <header>
      <div>
        <h2>{{ selectedLabel }}</h2>
        <p class="muted small">
          {{ selectedEvents.filter((e) => !e.deadline).length }} 项安排 ·
          {{ selectedEvents.filter((e) => e.deadline).length }} 个 DDL
        </p>
      </div>
    </header>
    <p v-if="!selectedEvents.length && !dayShowsCursor" class="schedule-day-empty">
      这一天没有符合条件的安排
    </p>
    <section
      v-for="section in daySections"
      v-show="
        selectedEvents.some((e) => e.section === section.id) ||
        (section.id === 'timed' && dayShowsCursor)
      "
      :key="section.id"
      :aria-label="section.title"
      :data-section="section.id"
      class="schedule-day-section"
    >
      <h3>{{ section.title }}</h3>
      <ScheduleEventRows
        :events="
          selectedEvents.filter(
            (e) =>
              e.section === section.id &&
              (section.id !== 'timed' || !dayShowsCursor || dateMs(e.date) <= cursorTime.ms),
          )
        "
        :busy="!!store.busy"
        @open="emit('open', $event)"
        @status="(event, action) => emit('status', event, action)"
      />
      <template v-if="section.id === 'timed' && dayShowsCursor">
        <ScheduleTimeCursor :settings="cursor" :label="cursorTime.label" />
        <ScheduleEventRows
          :events="
            selectedEvents.filter((e) => e.section === 'timed' && dateMs(e.date) > cursorTime.ms)
          "
          :busy="!!store.busy"
          @open="emit('open', $event)"
          @status="(event, action) => emit('status', event, action)"
        />
      </template>
    </section>
  </div>
</template>
