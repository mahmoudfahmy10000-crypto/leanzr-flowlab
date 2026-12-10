/**
 * Blocks and ordering rules for a recorded production line.
 *
 * The line was recorded as 71 stages, each with the worker's actions in order. A block is one unit
 * of work: a run of consecutive stages that share a subject (the cabinet, the drum, the motor, the
 * wiring, quality checks, packing). Long runs are cut into blocks of at most `MAX_STAGES_PER_BLOCK`
 * stages so a block stays a shift-sized piece of work rather than half the line.
 *
 * The ordering rules are read off the recorded sequence itself, not invented: a block must finish
 * before the next one starts, the reverse order is forbidden, and a subject that the line returns to
 * later must not be moved ahead of its earlier block. Everything here is deterministic.
 */

export interface LineStage {
  stage: number;
  name: string;
  elements: string[];
}

export type BlockPhase = 'assembly' | 'quality' | 'packing';

export interface LineBlock {
  index: number;
  id: string;
  /** Arabic subject label, e.g. الكابينة. */
  subject: string;
  phase: BlockPhase;
  stageFrom: number;
  stageTo: number;
  stageCount: number;
  elementCount: number;
  /** The English stage names in the block, for checking against the recording. */
  stageNames: string[];
  worker: string;
}

export interface PrecedenceRule {
  kind: 'before';
  block: number;
  other: number;
  blockSubject: string;
  otherSubject: string;
}

export interface ForbiddenRule {
  kind: 'not_before';
  block: number;
  other: number;
  blockSubject: string;
  otherSubject: string;
  /** 'sequence' for the reverse of a precedence pair, 'repeat' when the line returns to a subject. */
  reason: 'sequence' | 'repeat';
}

export interface LinePlan {
  blocks: LineBlock[];
  precedence: PrecedenceRule[];
  forbidden: ForbiddenRule[];
  workers: string[];
}

export const MAX_STAGES_PER_BLOCK = 5;

/** The subject families, in the order they are tested. First match wins. */
const SUBJECTS: Array<{ match: string; subject: string }> = [
  { match: 'lqc', subject: 'فحص الجودة' },
  { match: 'packing', subject: 'التغليف' },
  { match: 'cabinet', subject: 'الكابينة' },
  { match: 'drum', subject: 'البرميل' },
  { match: 'motor', subject: 'الموتور' },
  { match: 'heater', subject: 'السخان' },
  { match: 'dispenser', subject: 'الموزع' },
  { match: 'door', subject: 'الباب' },
  { match: 'hose', subject: 'الخراطيم' },
  { match: 'harness', subject: 'الكهربا' },
  { match: 'wiring', subject: 'الكهربا' },
  { match: 'cable', subject: 'الكهربا' },
  { match: 'earth', subject: 'الكهربا' },
  { match: 'ground', subject: 'الكهربا' },
  { match: 'panel', subject: 'البانل' },
  { match: 'control', subject: 'البانل' },
  { match: 'weight', subject: 'الأثقال' },
  { match: 'balance', subject: 'الأثقال' },
  { match: 'shock', subject: 'المساعدين' },
  { match: 'screw', subject: 'المسامير' },
  { match: 'belt', subject: 'السير' },
  { match: 'pulley', subject: 'السير' },
  { match: 'filter', subject: 'الفلاتر' },
  { match: 'valve', subject: 'الفلاتر' },
];

/** Dummy staff names, so the line looks staffed. Assigned in order, one per block, and repeated. */
export const DUMMY_WORKERS = [
  'أحمد سمير',
  'محمود عبد الله',
  'سيد فتحي',
  'كريم مصطفى',
  'حسن إبراهيم',
  'عمرو خالد',
  'طارق ياسين',
  'وليد رشاد',
  'إسلام فؤاد',
  'مصطفى كامل',
];

/**
 * The subject is the family the stage names first: "Motor Assembly to Drum" is about the motor, and
 * "Drum Insertion into Cabinet" is about the drum. Quality checks and packing are phases, so they
 * win wherever they appear.
 */
export function subjectOf(stageName: string): string {
  const lower = stageName.toLowerCase();
  if (lower.includes('lqc')) return 'فحص الجودة';
  if (lower.includes('packing')) return 'التغليف';
  let best: { at: number; subject: string } | null = null;
  for (const entry of SUBJECTS) {
    const at = lower.indexOf(entry.match);
    if (at < 0) continue;
    if (!best || at < best.at) best = { at, subject: entry.subject };
  }
  return best ? best.subject : 'عام';
}

export function phaseOf(stageName: string): BlockPhase {
  const lower = stageName.toLowerCase();
  if (lower.includes('lqc')) return 'quality';
  if (lower.includes('packing')) return 'packing';
  return 'assembly';
}

export function buildLinePlan(stages: LineStage[], workers: string[] = DUMMY_WORKERS): LinePlan {
  const runs: Array<{ subject: string; phase: BlockPhase; stages: LineStage[] }> = [];
  for (const stage of stages) {
    const subject = subjectOf(stage.name);
    const phase = phaseOf(stage.name);
    const last = runs[runs.length - 1];
    if (last && last.subject === subject && last.phase === phase) last.stages.push(stage);
    else runs.push({ subject, phase, stages: [stage] });
  }

  // A long run becomes several blocks of at most MAX_STAGES_PER_BLOCK stages, cut evenly.
  const chunks: Array<{ subject: string; phase: BlockPhase; stages: LineStage[] }> = [];
  for (const run of runs) {
    const pieces = Math.ceil(run.stages.length / MAX_STAGES_PER_BLOCK);
    if (pieces === 1) {
      chunks.push(run);
      continue;
    }
    const size = Math.ceil(run.stages.length / pieces);
    for (let i = 0; i < run.stages.length; i += size) {
      chunks.push({ subject: run.subject, phase: run.phase, stages: run.stages.slice(i, i + size) });
    }
  }

  const blocks: LineBlock[] = chunks.map((chunk, position) => {
    const first = chunk.stages[0];
    const last = chunk.stages[chunk.stages.length - 1];
    return {
      index: position + 1,
      id: `blk-${position + 1}`,
      subject: chunk.subject,
      phase: chunk.phase,
      stageFrom: first.stage,
      stageTo: last.stage,
      stageCount: chunk.stages.length,
      elementCount: chunk.stages.reduce((sum, stage) => sum + stage.elements.length, 0),
      stageNames: chunk.stages.map((stage) => stage.name),
      worker: workers[position % workers.length],
    };
  });

  const precedence: PrecedenceRule[] = [];
  const forbidden: ForbiddenRule[] = [];
  for (let i = 0; i + 1 < blocks.length; i++) {
    const before = blocks[i];
    const after = blocks[i + 1];
    precedence.push({
      kind: 'before',
      block: before.index,
      other: after.index,
      blockSubject: before.subject,
      otherSubject: after.subject,
    });
    forbidden.push({
      kind: 'not_before',
      block: after.index,
      other: before.index,
      blockSubject: after.subject,
      otherSubject: before.subject,
      reason: 'sequence',
    });
  }

  // A subject the line returns to later keeps its recorded order: the later block may not jump ahead.
  const seen: Record<string, number> = {};
  for (const block of blocks) {
    const previous = seen[block.subject];
    if (previous !== undefined) {
      forbidden.push({
        kind: 'not_before',
        block: block.index,
        other: previous,
        blockSubject: block.subject,
        otherSubject: blocks[previous - 1].subject,
        reason: 'repeat',
      });
    }
    seen[block.subject] = block.index;
  }

  const usedWorkers = Array.from(new Set(blocks.map((block) => block.worker)));
  return { blocks, precedence, forbidden, workers: usedWorkers };
}
