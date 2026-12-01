import { useMemo, useState } from 'react'
import { useAdminData } from '../../context/AdminDataContext.js'
import { useToast } from '../../context/ToastContext.jsx'
import { supabase } from '../../lib/supabaseClient.js'
import { fmtDate } from '../../lib/format.js'
import { computeEventStats, keyOf } from '../../lib/stats.js'

// Where officers check and correct what the Dashboard says: each event's
// impact figure (with every answer behind it), and the Dashboard's own wording.
// Figures stay attached to events so headline totals always reconcile.
export default function Summaries() {
  const { roster, orgs, events, signups, logs, dashboardContent, refresh } = useAdminData()
  const toast = useToast()
  const [busy, setBusy] = useState(null)
  const [heading, setHeading] = useState(dashboardContent?.impact_heading || '')
  const [intro, setIntro] = useState(dashboardContent?.impact_intro || '')

  // Notes and wording need the columns added at the end of schema.sql. Without
  // them, figures can still be edited.
  const canNote = events.length > 0 && 'impact_note' in events[0]
  const canWord = dashboardContent != null

  const orgsById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs])
  const nameByEmail = useMemo(() => new Map(roster.map((r) => [keyOf(r.email), r.full_name])), [roster])

  const rows = useMemo(
    () =>
      [...events]
        .sort((a, b) => (a.event_date || '').localeCompare(b.event_date || ''))
        .map((ev) => {
          const answers = logs
            .filter((l) => l.event_id === ev.id && l.quantity != null && l.quantity !== '')
            .map((l) => ({ id: l.id, name: nameByEmail.get(keyOf(l.member_email)) || l.member_email, n: Number(l.quantity) }))
            .sort((a, b) => b.n - a.n)
          const stats = computeEventStats(ev, { signups, logs })
          const disagree =
            ev.impact_mode !== 'sum' && !stats.overridden && new Set(answers.map((a) => a.n)).size > 1
          return { ev, org: orgsById.get(ev.org_id), answers, stats, disagree }
        })
        .filter((r) => r.answers.length > 0 || r.stats.overridden),
    [events, logs, signups, nameByEmail, orgsById],
  )
  const toReview = rows.filter((r) => r.disagree).length
  const usedOrgs = orgs.filter((o) => rows.some((r) => r.ev.org_id === o.id))

  async function save(key, query) {
    setBusy(key)
    const { data, error } = await query.select()
    setBusy(null)
    if (error || !data?.length) {
      toast('Could not save that change.')
      return
    }
    toast('Saved.')
    await refresh()
  }
  const saveEvent = (ev, patch) => save(ev.id, supabase.from('events').update(patch).eq('id', ev.id))

  return (
    <>
      <div className="pagehead">
        <h1>Summaries</h1>
        <p>Check and correct what the Dashboard reports.</p>
      </div>

      {toReview > 0 && (
        <div className="flag">
          {toReview} averaged event{toReview === 1 ? '' : 's'} where members gave different answers. Open the answers,
          then set the right figure or change how it is counted.
        </div>
      )}

      <section>
        <div className="plate">
          <h2>Event Figures</h2>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Answers</th>
                <th className="n">Sum</th>
                <th className="n">Average</th>
                <th>Counted As</th>
                <th className="n">Figure</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ ev, org, answers, stats, disagree }) => (
                <tr key={ev.id}>
                  <td>
                    <b>{org?.name || ev.org_id}</b>
                    <br />
                    <small>{fmtDate(ev.event_date)}</small>
                  </td>
                  <td>
                    <details>
                      <summary>
                        {answers.length} answer{answers.length === 1 ? '' : 's'}
                        {disagree && <em className="cu-pill">Differ</em>}
                      </summary>
                      {answers.map((a) => (
                        <div key={a.id}>
                          <b>{a.n}</b> {a.name}
                        </div>
                      ))}
                    </details>
                  </td>
                  <td className="n">{stats.reported}</td>
                  <td className="n">{answers.length ? (stats.reported / answers.length).toFixed(1) : '—'}</td>
                  <td>
                    <select
                      aria-label="Counted as"
                      value={ev.impact_mode === 'sum' ? 'sum' : 'average'}
                      disabled={busy === ev.id}
                      onChange={(e) => saveEvent(ev, { impact_mode: e.target.value })}
                    >
                      <option value="average">Average (group total)</option>
                      <option value="sum">Add together (each own)</option>
                    </select>
                  </td>
                  <td className="n">
                    <input
                      key={`fig-${ev.impact_override ?? ''}`}
                      type="number"
                      min="0"
                      aria-label="Figure"
                      className="impact-input"
                      defaultValue={ev.impact_override ?? ''}
                      placeholder={String(stats.calculated)}
                      title="Type a number to replace the calculated figure. Clear it to go back."
                      onBlur={(e) => {
                        const raw = e.target.value.trim()
                        const next = raw === '' ? null : Math.max(0, Number(raw))
                        if (next !== (ev.impact_override ?? null)) saveEvent(ev, { impact_override: next })
                      }}
                    />
                    {stats.overridden && <em className="cu-pill">Manual</em>}
                  </td>
                  <td>
                    <input
                      key={`note-${ev.impact_note ?? ''}`}
                      type="text"
                      aria-label="Note"
                      defaultValue={ev.impact_note ?? ''}
                      placeholder={canNote ? 'Why this figure' : 'Needs database update'}
                      disabled={!canNote}
                      onBlur={(e) => {
                        const next = e.target.value.trim() || null
                        if (next !== (ev.impact_note ?? null)) saveEvent(ev, { impact_note: next })
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">
          Only approved logs count. A typed figure replaces the calculation everywhere until you clear it; its note shows
          under the Dashboard totals.
        </p>
      </section>

      <section>
        <div className="plate">
          <h2>Metric Names</h2>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Partner</th>
                <th>Metric on the Dashboard</th>
              </tr>
            </thead>
            <tbody>
              {usedOrgs.map((o) => (
                <tr key={o.id}>
                  <td>{o.name}</td>
                  <td>
                    <input
                      key={o.impact_metric || ''}
                      type="text"
                      aria-label={`Metric for ${o.name}`}
                      defaultValue={o.impact_metric || ''}
                      placeholder="None — left out of the Dashboard totals"
                      onBlur={(e) => {
                        const next = e.target.value.trim() || null
                        if (next !== (o.impact_metric || null))
                          save(o.id, supabase.from('orgs').update({ impact_metric: next }).eq('id', o.id))
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">Partners with the same metric name are added into one Dashboard figure.</p>
      </section>

      <section>
        <div className="plate">
          <h2>Dashboard Wording</h2>
        </div>
        {!canWord && <div className="flag">Run the latest supabase/schema.sql to turn on wording edits.</div>}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save(
              'wording',
              supabase
                .from('dashboard_content')
                .update({ impact_heading: heading.trim() || null, impact_intro: intro.trim() || null })
                .eq('id', 1),
            )
          }}
        >
          <div className="fields one">
            <div>
              <label htmlFor="dcHeading">Impact heading</label>
              <input
                id="dcHeading"
                value={heading}
                placeholder="Impact This Semester"
                disabled={!canWord}
                onChange={(e) => setHeading(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="dcIntro">Summary text under the heading</label>
              <textarea
                id="dcIntro"
                rows={3}
                value={intro}
                disabled={!canWord}
                onChange={(e) => setIntro(e.target.value)}
              />
            </div>
          </div>
          <div className="formfoot">
            <button className="btn" type="submit" disabled={!canWord || busy === 'wording'}>
              Save Wording
            </button>
          </div>
        </form>
      </section>
    </>
  )
}
