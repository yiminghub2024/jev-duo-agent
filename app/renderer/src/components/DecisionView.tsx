import { useState } from 'react';
import { AlertCircle, Braces, Loader2, Paperclip, Plus, Scale, Trash2, X } from 'lucide-react';
import { api, newId, type Backend, type PendingFile, type Settings } from '../api';
import { useT } from '../i18n';
import { backendOptions, friendlyError } from './ChatView';
import { formatSize } from './Composer';
import { Dropdown } from './Dropdown';
import { CopyButton } from './Markdown';

type QType = 'choice' | 'score' | 'noul';
interface Criterion { key: string; label: string; description: string }

const sample = (t: (s: string) => string) => ({
  state: t('The customer says the monitor arrived cracked and wants a replacement.'),
  instructions: t('Which team should handle this request?'),
  criteria: [
    { key: newId(), label: 'returns', description: t('Returns, exchanges and shipping damage') },
    { key: newId(), label: 'billing', description: t('Payments and invoices') },
  ],
});

export function DecisionView({ settings }: { settings: Settings }) {
  const t = useT();
  const start = sample(t);
  const [backend, setBackend] = useState<Backend>(settings.backend === 'local' ? 'local' : settings.backend);
  const [type, setType] = useState<QType>('choice');
  const [state, setState] = useState(start.state);
  const [instructions, setInstructions] = useState(start.instructions);
  const [criteria, setCriteria] = useState<Criterion[]>(start.criteria);
  const [levels, setLevels] = useState<Criterion[]>(() => [
    t('Not urgent'), t('Somewhat urgent'), t('Urgent'),
  ].map((description) => ({ key: newId(), label: '', description })));
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [json, setJson] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, Record<string, unknown>> | null>(null);
  const [error, setError] = useState('');

  const questions = () => {
    if (json !== null) return JSON.parse(json) as Record<string, unknown>;
    return type === 'choice'
      ? { decision: { type: 'choice', instructions, criteria: Object.fromEntries(criteria.filter((c) => c.label.trim()).map((c) => [c.label.trim(), c.description])) } }
      : type === 'score'
        ? { decision: { type: 'score', instructions, criteria: levels.filter((l) => l.description.trim()).map((l) => l.description.trim()) } }
        : { decision: { type: 'noul', instructions } };
  };

  async function run() {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      setResult(await api.decide({
        backend, state, questions: questions(),
        attachments: files.map((f) => (f.path ? { path: f.path } : { mime: f.mime, data: f.data })),
      }));
    } catch (err) {
      setError(friendlyError((err as Error).message, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="chat decide">
      <header className="chat-header drag">
        <div className="chat-title">{t('Decisions')}</div>
        <div className="header-controls no-drag">
          <Dropdown<Backend> title={t('Backend')} value={backend} options={backendOptions(t)} onChange={setBackend} align="right" />
        </div>
      </header>
      <div className="messages">
        <div className="decide-page">
          <div className="decide-intro">
            <Scale size={20} />
            <div>
              <h2>{t('Typed decisions')}</h2>
              <p className="muted">{t('Ask System One a structured question and get a typed answer instead of free text.')}</p>
            </div>
          </div>

          <div className="card">
            <label className="field">
              <span className="field-label">{t('Context')}</span>
              <textarea rows={4} value={state} onChange={(e) => setState(e.target.value)} />
            </label>
            <div className="decide-files">
              {files.map((f) => (
                <span className="attachment-chip small" key={f.key}>
                  {f.preview && <img src={f.preview} alt="" />}
                  <span className="attachment-name">{f.name}</span>
                  <span className="attachment-size">{formatSize(f.size)}</span>
                  <button className="chip-remove" onClick={() => setFiles(files.filter((x) => x.key !== f.key))}><X size={12} /></button>
                </span>
              ))}
              <button className="button ghost small" onClick={async () => {
                const picked = await api.pickFiles().catch(() => []);
                setFiles([...files, ...picked.map((f) => ({ ...f, key: newId() }))]);
              }}>
                <Paperclip size={14} /> {t('Attach')}
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <strong>{t('Question')}</strong>
              <div className="spacer" />
              <button className={'chip' + (json !== null ? ' on' : '')} onClick={() => setJson(json === null ? JSON.stringify(questions(), null, 2) : null)}>
                <Braces size={13} /> JSON
              </button>
            </div>
            {json !== null ? (
              <textarea className="mono" rows={12} value={json} onChange={(e) => setJson(e.target.value)} />
            ) : (
              <>
                <div className="segmented">
                  <button className={type === 'choice' ? 'on' : ''} onClick={() => setType('choice')}>{t('Choice')}</button>
                  <button className={type === 'score' ? 'on' : ''} onClick={() => setType('score')}>{t('Score')}</button>
                  <button className={type === 'noul' ? 'on' : ''} onClick={() => setType('noul')}>{t('Yes / no probability')}</button>
                </div>
                <label className="field">
                  <span className="field-label">{t('Instructions')}</span>
                  <input value={instructions} onChange={(e) => setInstructions(e.target.value)} />
                </label>
                {type === 'score' && (
                  <div className="criteria">
                    <span className="field-label">{t('Rubric, lowest to highest')}</span>
                    {levels.map((c, i) => (
                      <div className="criterion" key={c.key}>
                        <span className="level-index">{i}</span>
                        <input value={c.description} placeholder={t('What this level means')} onChange={(e) => setLevels(levels.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                        <button className="icon-button small" disabled={levels.length <= 2} onClick={() => setLevels(levels.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                      </div>
                    ))}
                    <button className="button dashed small" onClick={() => setLevels([...levels, { key: newId(), label: '', description: '' }])}>
                      <Plus size={14} /> {t('Add level')}
                    </button>
                  </div>
                )}
                {type === 'choice' && (
                  <div className="criteria">
                    <span className="field-label">{t('Options')}</span>
                    {criteria.map((c, i) => (
                      <div className="criterion" key={c.key}>
                        <input className="criterion-key" value={c.label} placeholder={t('label')} onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                        <input value={c.description} placeholder={t('What this option means')} onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                        <button className="icon-button small" disabled={criteria.length <= 2} onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                      </div>
                    ))}
                    <button className="button dashed small" onClick={() => setCriteria([...criteria, { key: newId(), label: '', description: '' }])}>
                      <Plus size={14} /> {t('Add option')}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="decide-run">
            <button className="button primary" disabled={busy || !state.trim()} onClick={run}>
              {busy && <Loader2 size={15} className="spin" />} {t('Run decision')}
            </button>
          </div>

          {error && <div className="error-card"><AlertCircle size={16} /><span>{error}</span></div>}
          {result && (
            <div className="card result-card">
              {Object.entries(result).map(([id, answer]) => (
                <div key={id} className="result">
                  {'choice' in answer && <div className="result-big">{String(answer.choice)}</div>}
                  {'score' in answer && <div className="result-big">{t('Score')} {String(answer.score)}</div>}
                  {'noul' in answer && typeof answer.noul === 'number' && (
                    <div className="result-meter">
                      <div className="result-big">{(answer.noul * 100).toFixed(1)}%</div>
                      <div className="meter"><span style={{ width: answer.noul * 100 + '%' }} /></div>
                      <span className="muted">{t('Probability of yes')}</span>
                    </div>
                  )}
                  <pre className="result-json">{JSON.stringify(answer, null, 2)}</pre>
                  <CopyButton text={JSON.stringify(result, null, 2)} label={t('Copy JSON')} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
