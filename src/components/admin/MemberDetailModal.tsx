'use client';

import { useState, useEffect } from 'react';
import type { Member, MemberFormData } from '@/lib/admin/types';
import { createClient } from '@/utils/supabase/client';
import AdminIcon from './AdminIcon';
import { formatClassTime } from '@/lib/admin/utils';
import { getMemberStarLots } from '@/app/actions/stars';
import { STAR_VALIDITY_DAYS, daysUntil, formatExpiryDate, sessionsLabel } from '@/lib/starLots';
import type { StarLotSummary } from '@/types';

interface Props {
  member: Member;
  isEdit: boolean;
  onClose: () => void;
  onSave: (id: string, data: MemberFormData) => void;
}

export default function MemberDetailModal({ member, isEdit: initEdit, onClose, onSave }: Props) {
  const [isEdit, setIsEdit] = useState(initEdit);
  const [form, setForm] = useState<MemberFormData>({
    name: member.name,
    email: member.email,
    phone: member.phone,
    stars: member.stars,
    status: member.status,
  });
  const [histTab, setHistTab] = useState<'upcoming' | 'history'>('upcoming');

  const set = <K extends keyof MemberFormData>(k: K, v: MemberFormData[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [history, setHistory] = useState<any[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [upcoming, setUpcoming] = useState<any[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(true);

  useEffect(() => {
    async function loadBookings() {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('bookings')
        .select(`
          id,
          status,
          stars_spent,
          machine_id,
          machines ( label ),
          class_sessions (
            title,
            date,
            start_time,
            instructors ( name )
          )
        `)
        .eq('member_id', member.id);

      if (data && !error) {
         const now = new Date();
         // eslint-disable-next-line @typescript-eslint/no-explicit-any
         const upc: any[] = [];
         // eslint-disable-next-line @typescript-eslint/no-explicit-any
         const hist: any[] = [];
         
         // eslint-disable-next-line @typescript-eslint/no-explicit-any
         data.forEach((b: any) => {
           const session = b.class_sessions;
           if (!session) return;
           const sessionDate = new Date(`${session.date}T${session.start_time}-05:00`);
           const machineLabel = b.machines?.label || 'Máquina no asig.';
           
           const item = {
             id: b.id,
             title: session.title,
             instructor: session.instructors?.name || 'Instructor',
             date: session.date,
             time: session.start_time.substring(0, 5),
             machine: machineLabel,
             status: b.status,
             stars: b.stars_spent || 0
           };
           
           if (b.status === 'confirmed' && sessionDate >= now) {
             upc.push(item);
           } else {
             if (b.status === 'completed' || (b.status === 'confirmed' && sessionDate < now)) item.status = 'completada';
             else if (b.status === 'cancelled') item.status = 'cancelada';
             else if (b.status === 'no_show') item.status = 'inasistencia';
             hist.push(item);
           }
         });
         
         upc.sort((a, b) => new Date(`${a.date}T${a.time}-05:00`).getTime() - new Date(`${b.date}T${b.time}-05:00`).getTime());
         hist.sort((a, b) => new Date(`${b.date}T${b.time}-05:00`).getTime() - new Date(`${a.date}T${a.time}-05:00`).getTime());
         
         setUpcoming(upc);
         setHistory(hist);
      }
      setLoadingBookings(false);
    }
    loadBookings();
  }, [member.id]);

  const [lots, setLots] = useState<StarLotSummary[]>([]);
  const [loadingLots, setLoadingLots] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getMemberStarLots(member.id).then((data) => {
      if (cancelled) return;
      setLots(data);
      setLoadingLots(false);
    });
    return () => { cancelled = true; };
  }, [member.id, member.stars]);

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal modal-sm">
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ width: 48, height: 48, borderRadius: '50%', background: member.color + '22', color: member.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, fontWeight: 800, flexShrink: 0 }}>
              {member.initials}
            </div>
            <div>
              <div className="modal-title" style={{ fontSize: 17 }}>{member.name}</div>
              <div className="modal-subtitle">{member.email} · Miembro desde {member.joined}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={() => setIsEdit((e) => !e)}
              className={isEdit ? 'btn-primary' : 'btn-secondary'}
              style={{ padding: '7px 14px', fontSize: 12.5, margin: 0 }}
            >
              <AdminIcon name={isEdit ? 'check' : 'edit'} size={13} />
              {isEdit ? 'Editando' : 'Editar'}
            </button>
            <button className="modal-close" onClick={onClose}><AdminIcon name="x" size={14} /></button>
          </div>
        </div>

        <div className="modal-body">
          {/* Personal info */}
          <div className="form-section">
            <div className="form-section-title">Información personal</div>
            <div className="form-row cols-2">
              <div className="form-group">
                <label className="form-label">Nombre completo</label>
                {isEdit
                  ? <input className="form-input" value={form.name} onChange={(e) => set('name', e.target.value)} />
                  : <div style={{ padding: '10px 13px', background: 'var(--bg)', borderRadius: 10, fontSize: 13.5, fontWeight: 600, border: '1.5px solid var(--border)' }}>{member.name}</div>
                }
              </div>
              <div className="form-group">
                <label className="form-label">Estado</label>
                {isEdit
                  ? (
                    <div className="form-select-wrap">
                      <select className="form-select" value={form.status} onChange={(e) => set('status', e.target.value as 'activa' | 'inactiva')}>
                        <option value="activa">Activa</option>
                        <option value="inactiva">Inactiva</option>
                      </select>
                    </div>
                  )
                  : (
                    <div style={{
                      padding: '10px 13px', borderRadius: 10, fontSize: 13.5, fontWeight: 700,
                      border: '1.5px solid',
                      background: member.status === 'activa' ? '#E6F7F4' : 'var(--bg)',
                      borderColor: member.status === 'activa' ? '#0F8B76' : 'var(--border)',
                      color: member.status === 'activa' ? '#0F8B76' : 'var(--text-muted)',
                    }}>
                      {member.status === 'activa' ? '● Activa' : '○ Inactiva'}
                    </div>
                  )
                }
              </div>
            </div>
            <div className="form-row cols-2">
              <div className="form-group">
                <label className="form-label">Correo electrónico</label>
                {isEdit
                  ? <input className="form-input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
                  : <div style={{ padding: '10px 13px', background: 'var(--bg)', borderRadius: 10, fontSize: 13.5, fontWeight: 600, border: '1.5px solid var(--border)' }}>{member.email}</div>
                }
              </div>
              <div className="form-group">
                <label className="form-label">Celular</label>
                {isEdit
                  ? <input className="form-input" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
                  : <div style={{ padding: '10px 13px', background: 'var(--bg)', borderRadius: 10, fontSize: 13.5, fontWeight: 600, border: '1.5px solid var(--border)' }}>{member.phone}</div>
                }
              </div>
            </div>
          </div>

          {/* Stars */}
          <div className="form-section">
            <div className="form-section-title">Sesiones</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, padding: '16px 18px', background: 'var(--orange-light)', borderRadius: 12, border: '1.5px solid var(--orange-mid)' }}>
              <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--orange)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <AdminIcon name="star" size={22} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--orange)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>Balance actual</div>
                {isEdit ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                    <button
                      onClick={() => set('stars', Math.max(0, form.stars - 1))}
                      style={{ width: 32, height: 32, borderRadius: 8, border: '1.5px solid var(--orange-mid)', background: 'white', cursor: 'pointer', fontSize: 16, fontWeight: 700, color: 'var(--orange)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    >−</button>
                    <span style={{ fontSize: 28, fontWeight: 800, color: 'var(--orange)', letterSpacing: '-1px', minWidth: 40, textAlign: 'center' }}>{form.stars}</span>
                    <button
                      onClick={() => set('stars', form.stars + 1)}
                      style={{ width: 32, height: 32, borderRadius: 8, border: '1.5px solid var(--orange-mid)', background: 'white', cursor: 'pointer', fontSize: 16, fontWeight: 700, color: 'var(--orange)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    >+</button>
                    <span style={{ fontSize: 12, color: 'var(--orange)', fontWeight: 600 }}>sesiones</span>
                  </div>
                ) : (
                  <div style={{ fontSize: 30, fontWeight: 800, color: 'var(--orange)', letterSpacing: '-1px', marginTop: 2 }}>
                    {member.stars} <span style={{ fontSize: 14, fontWeight: 600 }}>sesiones</span>
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: 'var(--orange)', fontWeight: 600 }}>Equivale a</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--orange)' }}>{isEdit ? form.stars : member.stars} sesiones</div>
              </div>
            </div>

            {isEdit && form.stars > member.stars && (
              <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                Las {form.stars - member.stars} sesiones agregadas vencen en {STAR_VALIDITY_DAYS} días.
              </div>
            )}

            {/* Vigencia por lotes */}
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}>Vigencia</div>
              {loadingLots ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Cargando…</div>
              ) : lots.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Sin sesiones disponibles.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {lots.map((l) => {
                    const soon = l.expires_at ? daysUntil(l.expires_at) <= 7 : false;
                    return (
                      <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderRadius: 10, border: '1.5px solid var(--border)', background: 'var(--bg)', fontSize: 12.5, fontWeight: 600 }}>
                        <span>{sessionsLabel(l.remaining)}</span>
                        <span style={{ color: l.expires_at ? (soon ? '#C4376D' : 'var(--text)') : 'var(--text-muted)' }}>
                          {l.expires_at
                            ? `Vence el ${formatExpiryDate(l.expires_at)} (${daysUntil(l.expires_at)} d)`
                            : 'Sin vencimiento'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* History / Upcoming tabs */}
          <div className="form-section">
            <div className="hist-tabs">
              {([['upcoming', 'Clases reservadas'], ['history', 'Historial de clases']] as const).map(([k, l]) => (
                <div
                  key={k}
                  className={`hist-tab${histTab === k ? ' active' : ''}`}
                  onClick={() => setHistTab(k)}
                >
                  {l}
                  {histTab === k && (
                    <span style={{ marginLeft: 4, background: 'var(--orange)', color: 'white', fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 99 }}>
                      {k === 'upcoming' ? upcoming.length : history.length}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {histTab === 'upcoming' && (
              loadingBookings ? <div style={{ textAlign: 'center', padding: '28px 0', color: 'var(--text-muted)', fontSize: 13, fontWeight: 500 }}>Cargando clases...</div> :
              upcoming.length === 0
                ? <div style={{ textAlign: 'center', padding: '28px 0', color: 'var(--text-muted)', fontSize: 13, fontWeight: 500 }}>Sin clases reservadas próximamente</div>
                : upcoming.map((c, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', background: 'var(--orange-light)', borderRadius: 10, marginBottom: 8, border: '1.5px solid var(--orange-mid)' }}>
                    <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--orange)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', flexShrink: 0 }}>
                      <AdminIcon name="calendar" size={16} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--text)' }}>{c.title}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 500, marginTop: 2 }}>
                        {c.instructor} · {c.date} · {formatClassTime(c.time)}
                      </div>
                    </div>
                    <span style={{ fontSize: 10.5, fontWeight: 700, background: 'var(--orange)', color: 'white', padding: '3px 9px', borderRadius: 99 }}>Reservada</span>
                  </div>
                ))
            )}

            {histTab === 'history' && (
              loadingBookings ? <div style={{ textAlign: 'center', padding: '28px 0', color: 'var(--text-muted)', fontSize: 13, fontWeight: 500 }}>Cargando clases...</div> :
              history.length === 0
                ? <div style={{ textAlign: 'center', padding: '28px 0', color: 'var(--text-muted)', fontSize: 13, fontWeight: 500 }}>Sin historial de clases</div>
                : history.map((c) => (
                  <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', background: 'var(--bg)', borderRadius: 10, marginBottom: 8, border: '1.5px solid var(--border)' }}>
                    <div style={{ width: 38, height: 38, borderRadius: 10, background: c.status === 'completada' ? '#E6F7F4' : '#FEE2E2', display: 'flex', alignItems: 'center', justifyContent: 'center', color: c.status === 'completada' ? '#0F8B76' : '#DC2626', flexShrink: 0 }}>
                      <AdminIcon name={c.status === 'completada' ? 'check' : 'x'} size={15} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>{c.title}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 500, marginTop: 2 }}>{c.instructor} · {c.date} · {formatClassTime(c.time)}</div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 9px', borderRadius: 99, background: c.status === 'completada' ? '#E6F7F4' : '#FEE2E2', color: c.status === 'completada' ? '#0F8B76' : '#DC2626' }}>
                        {c.status}
                      </span>
                      {c.stars > 0 && <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--orange)' }}>−1 ★</span>}
                    </div>
                  </div>
                ))
            )}
          </div>
        </div>

        {isEdit && (
          <div className="modal-footer">
            <button className="btn-cancel" onClick={() => setIsEdit(false)}>Cancelar</button>
            <button
              className="btn-primary"
              style={{ margin: 0 }}
              onClick={() => { onSave(member.id, form); onClose(); }}
            >
              <AdminIcon name="check" size={14} /> Guardar cambios
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
