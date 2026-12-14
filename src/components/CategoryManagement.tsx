import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, FolderTree, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LOCALES, type Language } from '../locales';
import {
  categoryDescriptionLimit, categoryNameLimit, classificationCounts, isActiveCategory,
  normalizeCategoryName, type CategorySaveResult
} from '../rules/itemCategories';
import type { Category, InventoryItem } from '../types';

export function CategoryManagement({ categories, inventory, language, canManage, onSave, onBack }: {
  categories: readonly Category[];
  inventory: readonly InventoryItem[];
  language: Language;
  canManage: boolean;
  onSave: (category: Category, editing: boolean) => Promise<CategorySaveResult>;
  onBack: () => void;
}) {
  const t = LOCALES[language];
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [editor, setEditor] = useState<{ value: Category; editing: boolean; child: boolean }>();
  const [busyId, setBusyId] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const roots = categories.filter(category => !category.parentId);
  const counts = useMemo(() => classificationCounts(inventory), [inventory]);
  const search = normalizeCategoryName(query);
  const matches = (row: Category) => normalizeCategoryName(row.name + ' ' + (row.description ?? '')).includes(search);
  const sections = roots.filter(root => !filter || filter === root.id).map(root => {
    const allChildren = categories.filter(row => row.parentId === root.id);
    return { root, allChildren, children: allChildren.filter(row => matches(root) || matches(row)) };
  }).filter(({ root, children }) => matches(root) || children.length > 0);

  useEffect(() => { title.current?.focus(); }, []);

  const newCategory = (child: boolean, parentId?: string) => {
    setProblem(undefined);
    setEditor({ value: { id: 'cat-' + crypto.randomUUID(), name: '', parentId }, editing: false, child });
  };
  const save = async (value: Category, editing: boolean) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusyId(value.id);
    setProblem(undefined);
    try {
      const result = await onSave(value, editing);
      if ('problem' in result) setProblem(t[result.problem]);
      else setEditor(undefined);
    } catch {
      setProblem(t['categories.saveFailed']);
    } finally {
      submitting.current = false;
      setBusyId(undefined);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (editor) void save(editor.value, editor.editing);
  };
  const status = (row: Category) => row.active === false ? t['categories.archived']
    : isActiveCategory(row, categories) ? t['categories.active'] : t['categories.parentArchived'];
  const actions = (row: Category) => canManage && (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" disabled={Boolean(busyId)} onClick={() => {
        setProblem(undefined);
        setEditor({ value: row, editing: true, child: Boolean(row.parentId) });
      }}>{row.parentId ? t['categories.editChild'] : t['categories.edit']}</Button>
      <Button type="button" variant="outline" size="sm" disabled={Boolean(busyId)}
        onClick={() => void save({ ...row, active: row.active === false }, true)}>
        {busyId === row.id ? t['categories.saving'] : row.active === false ? t['categories.restore'] : t['categories.archive']}
      </Button>
    </div>
  );
  const selectClass = 'h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-slate-900';

  return (
    <section className="inv-inventory inv-workspace-page space-y-4" aria-labelledby={id + '-title'}>
      <div className="inv-inventory-banner">
        <Button type="button" variant="outline" className="inv-import-button" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />{t['categories.back']}
        </Button>
        <div className="inv-inventory-heading mt-3">
          <div>
            <h2 id={id + '-title'} ref={title} tabIndex={-1} className="outline-none">
              <FolderTree aria-hidden="true" />{t['categories.title']}
            </h2>
            <p>{t['categories.intro']}</p>
          </div>
          {canManage && <div className="inv-inventory-primary">
            <Button type="button" className="bg-indigo-600 text-white" onClick={() => newCategory(false)} disabled={Boolean(busyId)}>
              <Plus aria-hidden="true" />{t['categories.add']}
            </Button>
            <Button type="button" variant="outline" onClick={() => newCategory(true,
              roots.find(root => root.id === filter && root.active !== false)?.id)} disabled={Boolean(busyId)}>
              {t['categories.addChild']}
            </Button>
          </div>}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={id + '-search'}>{t['categories.search']}</Label>
            <Input id={id + '-search'} type="search" className="bg-background text-slate-900" value={query}
              onChange={event => setQuery(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + '-filter'}>{t['categories.parent']}</Label>
            <select id={id + '-filter'} className={selectClass} value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="">{t['categories.all']}</option>
              {roots.map(root => <option key={root.id} value={root.id}>{root.name}</option>)}
            </select>
          </div>
        </div>
        <p className="mt-3 text-sm text-blue-100">{t['categories.archiveNotice']}</p>
      </div>

      {problem && !editor && <p role="alert" className="text-sm text-red-700">{problem}</p>}
      {sections.length === 0 && <Card><CardContent className="py-5 text-sm text-slate-600">{t['categories.empty']}</CardContent></Card>}
      {sections.map(({ root, children, allChildren }) => (
        <Card key={root.id}>
          <CardHeader className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-2">
              <CardTitle className="wrap-anywhere">{root.name}</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{status(root)}</Badge>
                <Badge variant="secondary">{t['categories.items']} · {counts.get(root.id) ?? 0}</Badge>
                <Badge variant="secondary">{t['categories.children']} · {allChildren.length}</Badge>
              </div>
              {root.description && <p className="wrap-anywhere text-sm text-slate-600">{root.description}</p>}
            </div>
            {actions(root)}
          </CardHeader>
          <CardContent>
            {children.length ? (
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                {children.map(child => (
                  <li key={child.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div className="min-w-0 space-y-1">
                      <p className="wrap-anywhere font-semibold text-slate-900">{child.name}</p>
                      {child.description && <p className="wrap-anywhere text-sm text-slate-600">{child.description}</p>}
                      <p className="text-xs text-slate-600">{status(child)} · {t['categories.items']} {counts.get(child.id) ?? 0}</p>
                    </div>
                    {actions(child)}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-slate-600">{allChildren.length ? t['categories.empty'] : t['categories.noneChildren']}</p>}
          </CardContent>
        </Card>
      ))}

      {editor && canManage && (
        <Dialog open onOpenChange={open => { if (!open && !busyId) { setEditor(undefined); setProblem(undefined); } }}>
          <DialogContent className="sm:max-w-lg">
            <form onSubmit={submit} className="space-y-4" aria-busy={Boolean(busyId)}>
              <DialogHeader>
                <DialogTitle>{editor.child ? t[editor.editing ? 'categories.editChild' : 'categories.addChild']
                  : t[editor.editing ? 'categories.edit' : 'categories.add']}</DialogTitle>
                <DialogDescription>{t['categories.archiveNotice']}</DialogDescription>
              </DialogHeader>
              {editor.child && (
                <div className="space-y-2">
                  <Label htmlFor={id + '-parent'}>{t['categories.parent']}</Label>
                  <select id={id + '-parent'} className={selectClass} value={editor.value.parentId ?? ''} required
                    disabled={Boolean(busyId)} onChange={event => setEditor({
                      ...editor, value: { ...editor.value, parentId: event.target.value }
                    })}>
                    <option value="" disabled>{t['categories.chooseParent']}</option>
                    {roots.filter(root => root.active !== false || root.id === editor.value.parentId)
                      .map(root => <option key={root.id} value={root.id}>{root.name}</option>)}
                  </select>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor={id + '-name'}>{t['categories.name']}</Label>
                <Input id={id + '-name'} value={editor.value.name} required maxLength={categoryNameLimit}
                  disabled={Boolean(busyId)} onChange={event => setEditor({ ...editor, value: { ...editor.value, name: event.target.value } })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={id + '-description'}>{t['categories.description']}</Label>
                <textarea id={id + '-description'} className={selectClass + ' min-h-20 py-2'}
                  value={editor.value.description ?? ''} maxLength={categoryDescriptionLimit} disabled={Boolean(busyId)}
                  onChange={event => setEditor({ ...editor, value: { ...editor.value, description: event.target.value } })} />
              </div>
              {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditor(undefined)} disabled={Boolean(busyId)}>
                  {t['categories.cancel']}
                </Button>
                <Button type="submit" className="bg-indigo-600 text-white" disabled={Boolean(busyId)}>
                  {busyId ? t['categories.saving'] : t['categories.save']}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
