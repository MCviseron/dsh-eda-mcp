import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { EdaMcpKey } from './locales.ts'
import type { SettingsScope } from './settings-scope.ts'

export interface EdaMcpSettings {
  enabled?: boolean
  announceToAgent?: boolean
  toolCallTimeoutMs?: number
  edaExecutable?: string
  edaSessionId?: string
  allowAutoLayoutRouting?: boolean
}

export interface EdaMcpSettingsCardState {
  status: 'loading' | 'ready' | 'unavailable'
  config?: EdaMcpSettings
  writable: boolean
}

/** CLI/editor facts shown on the card, extracted from the diagnostics route. */
export interface EdaCardStatus {
  cliPath: string | null
  cliVersion: string | null
  connected: boolean | null
  hint: string | null
  raw: unknown
  error: string | null
}

export interface EdaMcpSettingsCardFace {
  hooks: {
    edaMcpSettingsCard: SnapshotStore<EdaMcpSettingsCardState>
  }
  save(draft: EdaMcpSettings): Promise<void>
  resetAll(): Promise<void>
  loadStatus(): Promise<EdaCardStatus>
  testConnection(): Promise<EdaCardStatus>
  reconnect(): Promise<void>
}

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null

/**
 * Tolerant extraction: the bridge owns the eda_status shape (cli:{path,version},
 * connected, hint per the frozen contract); older/alternate field names and the
 * host-side resolver answer are accepted as fallbacks so the card never blanks.
 */
function extractStatus(body: {
  ok?: boolean
  cli?: { executable?: string } | null
  eda?: { ok?: boolean; status?: unknown; raw?: string | null; error?: string | null } | null
}): EdaCardStatus {
  const eda = body.eda ?? undefined
  const status = (eda?.status !== null && typeof eda?.status === 'object' ? eda?.status : undefined) as
    { cli?: { path?: unknown; version?: unknown }; cliPath?: unknown; cliVersion?: unknown; version?: unknown; connected?: unknown; hint?: unknown } | undefined
  const cliPath = asString(status?.cli?.path) ?? asString(status?.cliPath) ?? asString(body.cli?.executable)
  const cliVersion = asString(status?.cli?.version) ?? asString(status?.cliVersion) ?? asString(status?.version)
  const connected = typeof status?.connected === 'boolean' ? status.connected : null
  return {
    cliPath,
    cliVersion,
    connected,
    hint: asString(status?.hint),
    raw: status ?? eda?.raw ?? null,
    error: eda?.error ?? (body.ok === true ? null : 'diagnostics route unavailable'),
  }
}

export class EdaMcpSettingsCardController {
  private readonly store = createSnapshotStore<EdaMcpSettingsCardState>({ status: 'loading', writable: false })
  private readonly disposeScope: () => void

  constructor(private readonly scope: SettingsScope<EdaMcpSettings>) {
    this.disposeScope = scope.subscribe(() => { this.sync() })
    this.sync()
  }

  private sync(): void {
    const snapshot = this.scope.getSnapshot()
    this.store.set({
      status: snapshot.status,
      config: snapshot.value,
      writable: snapshot.writable,
    })
  }

  inject(): EdaMcpSettingsCardFace {
    return {
      hooks: { edaMcpSettingsCard: this.store },
      save: async (draft) => { await this.save(draft) },
      resetAll: async () => { await this.resetAll() },
      loadStatus: async () => await this.loadStatus(),
      testConnection: async () => await this.testConnection(),
      reconnect: async () => { await this.reconnect() },
    }
  }

  dispose(): void {
    this.disposeScope()
  }

  private async save(draft: EdaMcpSettings): Promise<void> {
    for (const [field, value] of Object.entries(draft)) {
      if (value === undefined || value === null || value === '') {
        await this.scope.unset(field)
      } else {
        await this.scope.set(field, value)
      }
    }
  }

  private async resetAll(): Promise<void> {
    const snapshot = this.scope.getSnapshot()
    const user = snapshot.user as Record<string, unknown> | undefined
    if (user === undefined) return
    for (const field of Object.keys(user)) {
      await this.scope.unset(field)
    }
  }

  private async loadStatus(): Promise<EdaCardStatus> {
    try {
      const response = await fetch('/api/dsh-eda-mcp/diagnostics', { method: 'POST' })
      const body = await response.json() as Parameters<typeof extractStatus>[0]
      return extractStatus(body)
    } catch (error) {
      return { cliPath: null, cliVersion: null, connected: null, hint: null, raw: null, error: error instanceof Error ? error.message : String(error) }
    }
  }

  private async testConnection(): Promise<EdaCardStatus> {
    const response = await fetch('/api/dsh-eda-mcp/test', { method: 'POST' })
    let body: Parameters<typeof extractStatus>[0] & { error?: string; message?: string }
    try {
      body = await response.json() as Parameters<typeof extractStatus>[0] & { error?: string; message?: string }
    } catch {
      throw new Error('HTTP ' + response.status)
    }
    if (!response.ok && body.eda === undefined) {
      throw new Error(body.error ?? body.message ?? 'HTTP ' + response.status)
    }
    return extractStatus(body)
  }

  private async reconnect(): Promise<void> {
    const response = await fetch('/api/dsh-eda-mcp/reconnect', { method: 'POST' })
    let body: { ok?: boolean; error?: string; message?: string } | undefined
    try {
      body = await response.json() as { ok?: boolean; error?: string; message?: string }
    } catch {
      body = undefined
    }
    if (!response.ok || body?.ok !== true) {
      throw new Error(body?.error ?? body?.message ?? `HTTP ${response.status}`)
    }
  }
}

/** Fields that become the bridge child's spawn env: a commit must be followed by /reconnect. */
const ENV_FIELDS: ReadonlyArray<keyof EdaMcpSettings> = ['allowAutoLayoutRouting', 'edaExecutable', 'edaSessionId', 'toolCallTimeoutMs']

export type EdaMcpSettingsCardProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'eda-mcp'>
  & InjectFace<EdaMcpSettingsCardFace>

const cardStyle: CSSProperties = {
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-3)',
  borderRadius: 12,
  color: 'var(--dsw-alias-label-primary)',
}

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 12,
  padding: '14px 16px',
}

const titleStyle: CSSProperties = {
  margin: 0,
  color: 'var(--dsw-alias-label-primary)',
  fontSize: 15,
  fontWeight: 600,
  lineHeight: 1.4,
}

const descriptionStyle: CSSProperties = {
  margin: '4px 0 0',
  color: 'var(--dsw-alias-label-tertiary)',
  fontSize: 13,
  lineHeight: 1.5,
}

const bodyStyle: CSSProperties = {
  borderTop: '1px solid var(--dsw-alias-border-l2)',
  margin: '0 16px',
  padding: '8px 0 12px',
}

const footerStyle: CSSProperties = {
  borderTop: '1px solid var(--dsw-alias-border-l2)',
  display: 'flex',
  justifyContent: 'flex-end',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 8,
  margin: '0 16px',
  padding: '12px 0 16px',
}

const fieldStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '12px 0',
}

const labelStyle: CSSProperties = {
  color: 'var(--dsw-alias-label-primary)',
  fontSize: 13,
  fontWeight: 500,
  lineHeight: 1.5,
}

const hintStyle: CSSProperties = {
  color: 'var(--dsw-alias-label-tertiary)',
  fontSize: 12,
  lineHeight: 1.5,
}

const inputStyle: CSSProperties = {
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-3)',
  color: 'var(--dsw-alias-label-primary)',
  borderRadius: 8,
  padding: '0 12px',
  height: 34,
  fontSize: 13,
  lineHeight: 1.5,
  width: '100%',
  boxSizing: 'border-box',
  font: 'inherit',
}

const buttonBaseStyle: CSSProperties = {
  appearance: 'none',
  font: 'inherit',
  cursor: 'pointer',
  border: '1px solid transparent',
  borderRadius: 8,
  padding: '6px 16px',
  fontSize: 13,
  lineHeight: 1.5,
}

const primaryButtonStyle: CSSProperties = {
  ...buttonBaseStyle,
  background: 'var(--dsw-alias-label-primary)',
  color: 'var(--dsw-alias-bg-layer-3)',
}

const secondaryButtonStyle: CSSProperties = {
  ...buttonBaseStyle,
  borderColor: 'var(--dsw-alias-border-l2)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-secondary)',
}

const disabledButtonStyle: CSSProperties = {
  opacity: 0.4,
  cursor: 'default',
}

interface FieldProps {
  label: string
  hint: string
  children: ReactNode
}

function Field(props: FieldProps) {
  return (
    <div style={fieldStyle}>
      <span style={labelStyle}>{props.label}</span>
      {props.children}
      <span style={hintStyle}>{props.hint}</span>
    </div>
  )
}

interface NumberFieldProps {
  label: string
  hint: string
  value: number | undefined
  disabled?: boolean
  onChange: (value: number | undefined) => void
}

function NumberField(props: NumberFieldProps) {
  return (
    <Field label={props.label} hint={props.hint}>
      <input
        type="number"
        value={props.value ?? ''}
        disabled={props.disabled}
        onChange={(event) => {
          const text = event.target.value.trim()
          if (text === '') {
            props.onChange(undefined)
            return
          }
          const parsed = Number(text)
          props.onChange(Number.isFinite(parsed) ? parsed : undefined)
        }}
        style={inputStyle}
      />
    </Field>
  )
}

interface TextFieldProps {
  label: string
  hint: string
  value: string | undefined
  placeholder?: string
  disabled?: boolean
  onChange: (value: string | undefined) => void
}

function TextField(props: TextFieldProps) {
  return (
    <Field label={props.label} hint={props.hint}>
      <input
        type="text"
        value={props.value ?? ''}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onChange={(event) => {
          const text = event.target.value.trim()
          props.onChange(text === '' ? undefined : text)
        }}
        style={inputStyle}
      />
    </Field>
  )
}

interface BooleanFieldProps {
  label: string
  hint: string
  value: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}

function BooleanField(props: BooleanFieldProps) {
  // The official settings pages use this exact primitive, so plugin toggles and
  // built-in toggles look and behave identically.
  return (
    <Field label={props.label} hint={props.hint}>
      <Switch
        checked={props.value}
        disabled={props.disabled === true}
        label={props.label}
        onChange={(next) => { props.onChange(next) }}
      />
    </Field>
  )
}

export function EdaMcpSettingsCard(props: EdaMcpSettingsCardProps) {
  const { t } = props
  const state = props.useEdaMcpSettingsCard(snapshot => snapshot)
  const [draft, setDraft] = useState<EdaMcpSettings>({})
  const [seeded, setSeeded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | undefined>()
  const [status, setStatus] = useState<EdaCardStatus | undefined>()
  const [statusLoading, setStatusLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const envTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingEnv = useRef<Partial<EdaMcpSettings>>({})

  const refreshStatus = async (): Promise<EdaCardStatus> => {
    setStatusLoading(true)
    try {
      const next = await props.loadStatus()
      setStatus(next)
      return next
    } finally {
      setStatusLoading(false)
    }
  }

  const cancelEnvAutoApply = (): void => {
    if (envTimer.current !== undefined) clearTimeout(envTimer.current)
    envTimer.current = undefined
    pendingEnv.current = {}
  }

  // Env-class fields reach the bridge only through its spawn env, so a commit
  // is followed by an explicit /reconnect: the host's own remount races (Lead
  // measured the running child keeping the old env until /reconnect).
  const applyEnvFields = async (fields: Partial<EdaMcpSettings>): Promise<void> => {
    if (Object.keys(fields).length === 0) return
    setApplying(true)
    setNotice(undefined)
    try {
      await props.save(fields)
      await props.reconnect()
      setNotice({ kind: 'ok', text: t('settings.autoApplied') })
      void refreshStatus()
    } catch (error) {
      setNotice({ kind: 'error', text: t('settings.autoApplyFailed') + ': ' + (error instanceof Error ? error.message : String(error)) })
    } finally {
      setApplying(false)
    }
  }

  const queueEnvField = (field: keyof EdaMcpSettings, value: unknown): void => {
    pendingEnv.current = { ...pendingEnv.current, [field]: value }
    if (envTimer.current !== undefined) clearTimeout(envTimer.current)
    envTimer.current = setTimeout(() => {
      envTimer.current = undefined
      const fields = pendingEnv.current
      pendingEnv.current = {}
      void applyEnvFields(fields)
    }, 600)
  }

  useEffect(() => () => { if (envTimer.current !== undefined) clearTimeout(envTimer.current) }, [])

  useEffect(() => {
    if (!seeded && state.status === 'ready') {
      setDraft(state.config ?? {})
      setSeeded(true)
    }
  }, [seeded, state.status, state.config])

  useEffect(() => {
    void refreshStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (state.status === 'loading') return null

  const disabled = !state.writable || saving || testing || reconnecting || applying
  const update = (field: keyof EdaMcpSettings, value: unknown): void => {
    setDraft(current => ({ ...current, [field]: value }))
  }
  const clearNotice = (): void => { setNotice(undefined) }

  const onSave = async (): Promise<void> => {
    cancelEnvAutoApply()
    setSaving(true)
    setNotice(undefined)
    const envChanged = ENV_FIELDS.some(field => (draft[field] ?? null) !== (state.config?.[field] ?? null))
    try {
      await props.save(draft)
      if (envChanged) {
        await props.reconnect()
        setNotice({ kind: 'ok', text: t('settings.autoApplied') })
      } else {
        setNotice({ kind: 'ok', text: t('settings.saved') })
      }
      void refreshStatus()
    } catch (error) {
      setNotice({ kind: 'error', text: t('settings.saveFailed') + ': ' + (error instanceof Error ? error.message : String(error)) })
    } finally {
      setSaving(false)
    }
  }

  const onReset = async (): Promise<void> => {
    cancelEnvAutoApply()
    setSaving(true)
    setNotice(undefined)
    const envWasSet = ENV_FIELDS.some(field => state.config?.[field] !== undefined)
    try {
      await props.resetAll()
      setDraft(state.config ?? {})
      if (envWasSet) {
        await props.reconnect()
        setNotice({ kind: 'ok', text: t('settings.autoApplied') })
      } else {
        setNotice({ kind: 'ok', text: t('settings.saved') })
      }
      void refreshStatus()
    } catch (error) {
      setNotice({ kind: 'error', text: t('settings.saveFailed') + ': ' + (error instanceof Error ? error.message : String(error)) })
    } finally {
      setSaving(false)
    }
  }

  const onTest = async (): Promise<void> => {
    cancelEnvAutoApply()
    setTesting(true)
    setNotice(undefined)
    try {
      await props.save(draft)
      const next = await props.testConnection()
      setStatus(next)
      if (next.error !== null) {
        setNotice({ kind: 'error', text: t('settings.testFailed') + ': ' + next.error })
      } else if (next.connected === false) {
        setNotice({ kind: 'error', text: t('settings.testFailed') + ': ' + t('settings.editorDisconnectedHint') })
      } else {
        setNotice({ kind: 'ok', text: t('settings.testOk') })
      }
    } catch (error) {
      setNotice({ kind: 'error', text: t('settings.testFailed') + ': ' + (error instanceof Error ? error.message : String(error)) })
    } finally {
      setTesting(false)
    }
  }

  const onReconnect = async (): Promise<void> => {
    cancelEnvAutoApply()
    setReconnecting(true)
    setNotice(undefined)
    try {
      await props.save(draft)
      await props.reconnect()
      setNotice({ kind: 'ok', text: t('settings.reconnectOk') })
      void refreshStatus()
    } catch (error) {
      setNotice({ kind: 'error', text: t('settings.reconnectFailed') + ': ' + (error instanceof Error ? error.message : String(error)) })
    } finally {
      setReconnecting(false)
    }
  }

  const noticeStyle: CSSProperties = {
    margin: '8px 0 0',
    fontSize: 12,
    lineHeight: 1.5,
    color: notice?.kind === 'ok' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-error)',
  }

  const statusRowStyle: CSSProperties = {
    display: 'flex',
    gap: 8,
    fontSize: 12,
    lineHeight: 1.6,
  }
  const statusKeyStyle: CSSProperties = {
    color: 'var(--dsw-alias-label-tertiary)',
    flex: '0 0 auto',
    minWidth: 110,
  }
  const statusValueStyle: CSSProperties = {
    color: 'var(--dsw-alias-label-primary)',
    wordBreak: 'break-all',
  }
  const editorText = status === undefined || status.connected === null
    ? t('settings.unknown')
    : status.connected ? t('settings.connected') : t('settings.disconnected')
  const editorColor = status?.connected === true
    ? 'var(--dsw-alias-state-success-primary)'
    : status?.connected === false ? 'var(--dsw-alias-label-error)' : undefined

  return (
    <div style={cardStyle}>
      <header style={headerStyle}>
        <div>
          <h3 style={titleStyle}>{t('settings.title')}</h3>
          <p style={descriptionStyle}>{t('settings.description')}</p>
        </div>
      </header>

      <div style={bodyStyle}>
        <BooleanField
          label={t('settings.enabled')}
          hint={t('settings.enabledHint')}
          value={draft.enabled ?? true}
          disabled={disabled}
          onChange={(value) => { clearNotice(); update('enabled', value) }}
        />
        <BooleanField
          label={t('settings.announceToAgent')}
          hint={t('settings.announceToAgentHint')}
          value={draft.announceToAgent ?? true}
          disabled={disabled}
          onChange={(value) => { clearNotice(); update('announceToAgent', value) }}
        />
        <BooleanField
          label={t('settings.allowAutoLayoutRouting')}
          hint={t('settings.allowAutoLayoutRoutingHint')}
          value={draft.allowAutoLayoutRouting ?? false}
          disabled={disabled}
          onChange={(value) => { clearNotice(); update('allowAutoLayoutRouting', value); cancelEnvAutoApply(); void applyEnvFields({ allowAutoLayoutRouting: value }) }}
        />
        <NumberField
          label={t('settings.toolCallTimeoutMs')}
          hint={t('settings.toolCallTimeoutMsHint')}
          value={draft.toolCallTimeoutMs}
          disabled={disabled}
          onChange={(value) => { clearNotice(); update('toolCallTimeoutMs', value); queueEnvField('toolCallTimeoutMs', value) }}
        />
        <TextField
          label={t('settings.edaExecutable')}
          hint={t('settings.edaExecutableHint')}
          value={draft.edaExecutable}
          placeholder="lceda-pro.exe"
          disabled={disabled}
          onChange={(value) => { clearNotice(); update('edaExecutable', value); queueEnvField('edaExecutable', value) }}
        />
        <TextField
          label={t('settings.edaSessionId')}
          hint={t('settings.edaSessionIdHint')}
          value={draft.edaSessionId}
          disabled={disabled}
          onChange={(value) => { clearNotice(); update('edaSessionId', value); queueEnvField('edaSessionId', value) }}
        />

        <p style={{ ...hintStyle, margin: '4px 0 0' }}>{t('settings.envAutoReconnectHint')}</p>

        <div style={fieldStyle}>
          <span style={labelStyle}>{t('settings.statusTitle')}</span>
          {statusLoading && status === undefined
            ? <span style={hintStyle}>{t('settings.statusLoading')}</span>
            : (
              <>
                <div style={statusRowStyle}>
                  <span style={statusKeyStyle}>{t('settings.cliPathLabel')}</span>
                  <span style={statusValueStyle}>{status?.cliPath ?? t('settings.notFound')}</span>
                </div>
                <div style={statusRowStyle}>
                  <span style={statusKeyStyle}>{t('settings.cliVersionLabel')}</span>
                  <span style={statusValueStyle}>{status?.cliVersion ?? t('settings.unknown')}</span>
                </div>
                <div style={statusRowStyle}>
                  <span style={statusKeyStyle}>{t('settings.editorLabel')}</span>
                  <span style={{ ...statusValueStyle, ...(editorColor === undefined ? {} : { color: editorColor }) }}>{editorText}</span>
                </div>
                {status?.error != null
                  ? <p role="status" style={{ ...hintStyle, margin: '4px 0 0', color: 'var(--dsw-alias-label-error)' }}>
                      {t('settings.statusUnavailable').replace('{reason}', status.error)}
                    </p>
                  : null}
                {status?.connected === false
                  ? <p style={{ ...hintStyle, margin: '4px 0 0' }}>{status.hint ?? t('settings.editorDisconnectedHint')}</p>
                  : null}
                {status?.raw != null
                  ? (
                    <details style={{ ...hintStyle, margin: '4px 0 0' }}>
                      <summary style={{ cursor: 'pointer' }}>{t('settings.statusRaw')}</summary>
                      <pre style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 240, overflow: 'auto' }}>
                        {JSON.stringify(status.raw, null, 2)}
                      </pre>
                    </details>
                  )
                  : null}
              </>
            )}
          <button
            type="button"
            onClick={() => { void refreshStatus() }}
            disabled={statusLoading}
            style={statusLoading ? { ...secondaryButtonStyle, ...disabledButtonStyle, width: 'fit-content' } : { ...secondaryButtonStyle, width: 'fit-content' }}
          >
            {statusLoading ? t('settings.statusLoading') : t('settings.refreshStatus')}
          </button>
        </div>
      </div>

      <footer style={footerStyle}>
        {notice !== undefined
          ? <p style={noticeStyle} role="status">{notice.text}</p>
          : null}
        <button
          type="button"
          disabled={disabled}
          style={disabled ? { ...primaryButtonStyle, ...disabledButtonStyle } : primaryButtonStyle}
          onClick={() => { void onSave() }}
        >
          {t(saving ? 'settings.saving' : 'settings.save')}
        </button>
        <button
          type="button"
          disabled={disabled}
          style={disabled ? { ...secondaryButtonStyle, ...disabledButtonStyle } : secondaryButtonStyle}
          onClick={() => { void onReset() }}
        >
          {t('settings.resetAll')}
        </button>
        <button
          type="button"
          disabled={disabled}
          style={disabled ? { ...secondaryButtonStyle, ...disabledButtonStyle } : secondaryButtonStyle}
          onClick={() => { void onTest() }}
        >
          {t(testing ? 'settings.testingConnection' : 'settings.testConnection')}
        </button>
        <button
          type="button"
          disabled={disabled}
          style={disabled ? { ...secondaryButtonStyle, ...disabledButtonStyle } : secondaryButtonStyle}
          onClick={() => { void onReconnect() }}
        >
          {t(reconnecting ? 'settings.reconnecting' : 'settings.reconnect')}
        </button>
      </footer>
    </div>
  )
}
