export type AcpModel = {
  id: string
  name: string
  description?: string
}

export type AcpMode = {
  id: string
  name: string
  description?: string
}

export type AcpCommand = {
  name: string
  description?: string
}

export type AcpCatalog = {
  sessionId: string
  models: AcpModel[]
  currentModelId?: string
  modes: AcpMode[]
  currentModeId?: string
  commands: AcpCommand[]
  setModel: boolean
  setMode: boolean
  setConfigOption: boolean
}

export function emptyCatalog(sessionId = ""): AcpCatalog {
  return {
    sessionId,
    models: [],
    modes: [],
    commands: [],
    setModel: false,
    setMode: false,
    setConfigOption: false,
  }
}

export function parseCatalog(result: Record<string, unknown> | undefined): AcpCatalog {
  const catalog = emptyCatalog(String(result?.sessionId ?? ""))
  const models = record(result?.models)
  const modes = record(result?.modes)
  catalog.currentModelId = string(models?.currentModelId) ?? string(models?.current_model_id)
  catalog.models = list(models?.availableModels ?? models?.available_models).flatMap((item) => {
    const row = record(item)
    const id = string(row?.modelId) ?? string(row?.model_id) ?? string(row?.id)
    if (!id) return []
    return [{ id, name: string(row?.name) ?? id, description: string(row?.description) }]
  })
  catalog.currentModeId = string(modes?.currentModeId) ?? string(modes?.current_mode_id)
  catalog.modes = list(modes?.availableModes ?? modes?.available_modes).flatMap((item) => {
    const row = record(item)
    const id = string(row?.id)
    if (!id) return []
    return [{ id, name: string(row?.name) ?? id, description: string(row?.description) }]
  })
  catalog.commands = parseCommands(result?.availableCommands ?? result?.available_commands)

  for (const option of list(result?.configOptions ?? result?.config_options)) {
    const row = record(option)
    if (!row || row.type !== "select") continue
    const category = string(row.category) ?? string(row.configId) ?? string(row.id)
    const current = string(row.currentValue) ?? string(row.current_value)
    const choices = flattenOptions(row.options)
    if (category === "model" && choices.length > 0) {
      catalog.models = choices
      catalog.currentModelId = current ?? catalog.currentModelId
      catalog.setConfigOption = true
    }
    if (category === "mode" && choices.length > 0) {
      catalog.modes = choices.map((item) => ({ id: item.id, name: item.name, description: item.description }))
      catalog.currentModeId = current ?? catalog.currentModeId
      catalog.setConfigOption = true
    }
  }

  catalog.setModel = catalog.models.length > 0
  catalog.setMode = catalog.modes.length > 0
  return catalog
}

export function parseCommands(value: unknown): AcpCommand[] {
  return list(value).flatMap((item) => {
    const row = record(item)
    const name = string(row?.name)?.replace(/^\//, "")
    if (!name) return []
    return [{ name, description: string(row?.description) }]
  })
}

export function contentText(value: unknown): string {
  if (typeof value === "string") return value
  if (Array.isArray(value)) return value.map(contentText).join("")
  const row = record(value)
  if (!row) return ""
  if (typeof row.text === "string") return row.text
  if (row.content !== undefined) return contentText(row.content)
  return ""
}

function flattenOptions(value: unknown): AcpModel[] {
  return list(value).flatMap((item) => {
    const row = record(item)
    if (!row) return []
    if (Array.isArray(row.options)) return flattenOptions(row.options)
    const id = string(row.value) ?? string(row.id)
    if (!id) return []
    return [{ id, name: string(row.name) ?? id, description: string(row.description) }]
  })
}

function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  return value as Record<string, unknown>
}

function list(value: unknown) {
  return Array.isArray(value) ? value : []
}

function string(value: unknown) {
  return typeof value === "string" && value ? value : undefined
}
