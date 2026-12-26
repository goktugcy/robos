import { z } from 'zod'

// The assistants the server looks for on its own computer. Hermes Agent brings its own model and
// uses the robot through RobOS's tools; the others only serve a model, which RobOS gives the tools.
// `openai` is any other server with OpenAI's interface.
export const aiKinds = ['hermes', 'ollama', 'lmstudio', 'llamacpp', 'vllm', 'openai'] as const
export type AiKind = (typeof aiKinds)[number]
export type AiModel = {
  name: string
  // Whether it can use tools. Null when the service does not say.
  tools: boolean | null
  // Runs on somebody else's computer, although a local service offers it.
  cloud: boolean
}
export type AiService = {
  kind: AiKind
  models: AiModel[]
  // Hermes answers but has not been connected to this server yet.
  locked: boolean
}
export const aiChoice = z
  .object({
    enabled: z.boolean(),
    kind: z.enum(aiKinds).nullable(),
    model: z.string().max(200).nullable(),
    // The assistant may look at the camera's picture. A cloud model then receives it.
    pictures: z.boolean(),
  })
  .strict()
export type AiChoice = z.infer<typeof aiChoice>
export const aiDefaults: AiChoice = { enabled: false, kind: null, model: null, pictures: false }
export type ChatEntry = {
  id: number
  time: number
  // A step is something the assistant did with a tool.
  role: 'user' | 'assistant' | 'step' | 'error'
  text: string
}
export type Chat = { busy: boolean; entries: ChatEntry[] }
export type AiStatus = {
  choice: AiChoice
  services: AiService[]
  // Hermes has been given its own key to the robot's tools.
  hermes: boolean
  // Loopback address of the panel on its host, for programs that run there.
  address: string
}

// Minutes an administrator or pilot can let the assistant drive.
export const permissionMinutes = [1, 5, 15] as const
// The bounds of a single movement by the assistant.
export const moveLimits = { forward: 50, back: 20, turn: 180 } as const
// What the server goes on with by itself, as the assistant asked, out of such movements: driving
// around, or going to something that the camera analysis recognises.
export type Task = 'explore' | 'approach'
export type Permission = { until: number; moving: boolean; task: Task | null }
// How such a task went: the way driven forward, and why it ended.
export type TaskResult = {
  task: Task
  meters: number
  end: 'time' | 'stuck' | 'blind' | 'stopped' | 'reached' | 'lost'
}
