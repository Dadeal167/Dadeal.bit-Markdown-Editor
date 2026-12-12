const STORAGE_KEY = 'dadealbit-writing-goal-v1'
export const MAX_WRITING_GOAL = 1_000_000
const WORDS_PER_MINUTE = 300

function validGoal(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_WRITING_GOAL
}

export function parseWritingGoal(input: string) {
  const text = input.trim()
  const value = Number(text)
  return /^\d+$/.test(text) && validGoal(value) ? value : undefined
}

function readGoals(): Record<string, number> {
  const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return Object.create(null) as Record<string, number>
  return Object.assign(Object.create(null) as Record<string, number>,
    Object.fromEntries(Object.entries(saved).filter(([, value]) => validGoal(value))))
}

export function loadWritingGoal(id: string) {
  try { return readGoals()[id] ?? 0 }
  catch { return 0 }
}

export function saveWritingGoal(id: string, value: number) {
  if (!id || (value !== 0 && !validGoal(value))) return false
  try {
    let goals: Record<string, number>
    try { goals = readGoals() } catch { goals = Object.create(null) as Record<string, number> }
    if (value) goals[id] = value
    else delete goals[id]
    localStorage.setItem(STORAGE_KEY, JSON.stringify(goals))
    return true
  } catch { return false }
}

export function writingGoalProgress(wordCount: number, goal: number) {
  const percent = goal > 0 ? Math.min(100, Math.floor(wordCount * 100 / goal)) : 0
  return {
    percent,
    remaining: Math.max(0, goal - wordCount),
    extra: Math.max(0, wordCount - goal),
    readingMinutes: Math.ceil(wordCount / WORDS_PER_MINUTE),
  }
}
