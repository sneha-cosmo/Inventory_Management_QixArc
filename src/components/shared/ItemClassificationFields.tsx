import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { LOCALES, type Language } from '../../locales';
import { isActiveCategory, type CategorySaveResult, type ItemClassification } from '../../rules/itemCategories';
import type { Category, InventoryItem } from '../../types';

type FieldsProps = {
  categories: readonly Category[];
  value: ItemClassification;
  onChange: (value: ItemClassification) => void;
  language: Language;
  disabled?: boolean;
};

export function ItemClassificationFields({ categories, value, onChange, language, disabled }: FieldsProps) {
  const id = useId();
  const t = LOCALES[language];
  const categoryId = String(value.categoryId || '');
  const roots = categories.filter(row => !row.parentId);
  const children = categories.filter(row => row.parentId === categoryId && row.parentId);
  const options = (rows: readonly Category[], current: string) =>
    rows.filter(row => row.id === current || isActiveCategory(row, categories)).map(row => (
      <option key={row.id} value={row.id} disabled={!isActiveCategory(row, categories)}>
        {row.name}{isActiveCategory(row, categories) ? '' : ' · ' + t['categories.archived']}
      </option>
    ));
  const selectClass = 'h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm';

  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={id + '-category'}>{t['categories.category']}</Label>
        <select id={id + '-category'} className={selectClass} value={categoryId} disabled={disabled}
          onChange={event => onChange({ categoryId: event.target.value })}>
          <option value="">{t['categories.uncategorized']}</option>
          {categoryId && !roots.some(row => row.id === categoryId) && (
            <option value={categoryId} disabled>{t['categories.uncategorized']} · {categoryId}</option>
          )}
          {options(roots, categoryId)}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={id + '-subcategory'}>{t['categories.subcategory']}</Label>
        <select id={id + '-subcategory'} className={selectClass} value={value.subcategoryId ?? ''}
          disabled={disabled || !categoryId}
          onChange={event => onChange({ categoryId, subcategoryId: event.target.value || undefined })}>
          <option value="">{t['categories.noSubcategory']}</option>
          {options(children, value.subcategoryId ?? '')}
        </select>
      </div>
    </div>
  );
}

export function ItemClassificationDialog({ item, categories, language, onSave, onClose }: {
  item: InventoryItem;
  categories: readonly Category[];
  language: Language;
  onSave: (item: InventoryItem, value: ItemClassification) => Promise<CategorySaveResult>;
  onClose: () => void;
}) {
  const [value, setValue] = useState<ItemClassification>({ categoryId: item.categoryId, subcategoryId: item.subcategoryId });
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const t = LOCALES[language];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setProblem(undefined);
    try {
      const result = await onSave(item, value);
      if ('problem' in result) setProblem(t[result.problem]);
      else onClose();
    } catch {
      setProblem(t['categories.saveFailed']);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4" aria-busy={saving}>
          <DialogHeader>
            <DialogTitle>{t['categories.classify']} · {item.name}</DialogTitle>
            <DialogDescription>{t['categories.classificationHelp']}</DialogDescription>
          </DialogHeader>
          <ItemClassificationFields categories={categories} language={language} value={value} onChange={setValue} disabled={saving} />
          {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t['categories.cancel']}</Button>
            <Button type="submit" className="bg-indigo-600 text-white" disabled={saving}>
              {saving ? t['categories.saving'] : t['categories.save']}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
