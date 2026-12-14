import type { SupabaseClient } from '@supabase/supabase-js';
import { categoryFromRow, type Row } from './mappers';
import type { RemoteCategoryWriters } from './types';

export function createCategoryWriters(client: SupabaseClient): RemoteCategoryWriters {
  return {
    saveCategory: async (category, editing) => {
      const { data, error } = await client.rpc('save_item_category', {
        p_id: category.id,
        p_name: category.name,
        p_parent_id: category.parentId ?? null,
        p_description: category.description ?? null,
        p_active: category.active !== false,
        p_editing: editing,
        p_expected_updated_at: category.updatedAt ?? null
      }).single<Row>();
      if (error || !data) throw new Error(error?.message ?? 'categories.saveFailed');
      return categoryFromRow(data);
    },

    classifyItem: async (itemId, previous, next) => {
      const { error } = await client.rpc('set_item_classification', {
        p_id: itemId,
        p_category_id: next.categoryId || null,
        p_subcategory_id: next.subcategoryId || null,
        p_previous_category_id: previous.categoryId || null,
        p_previous_subcategory_id: previous.subcategoryId || null
      });
      if (error) throw new Error(error.message);
    }
  };
}
