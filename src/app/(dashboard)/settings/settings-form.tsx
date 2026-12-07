'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { saveSettingsAction } from '@/server/actions/admin-actions';

interface SettingRow {
  key: string;
  label: string;
  description: string;
  dataType: string;
  defaultValue: string;
  value: string;
  isDefault: boolean;
  options?: Array<{ value: string; label: string }>;
}

export function SettingsForm({
  groups,
  canEdit,
}: {
  groups: Array<{ group: string; settings: SettingRow[] }>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(groups.flatMap((group) => group.settings.map((setting) => [setting.key, setting.value]))),
  );
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const update = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setDirty((current) => new Set(current).add(key));
  };

  const save = async () => {
    setError(null);
    const payload = Array.from(dirty)
      .filter((key) => values[key] !== undefined)
      .map((key) => ({ key, value: values[key] }));
    if (payload.length === 0) return setError('Nothing has changed.');
    setSaving(true);
    const result = await saveSettingsAction({ values: payload });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Saved.');
    setDirty(new Set());
    router.refresh();
  };

  return (
    <>
      {groups.map((group) => (
        <Card key={group.group}>
          <CardHeader>
            <CardTitle className="text-sm">{group.group}</CardTitle>
            <CardDescription>{group.settings.length} setting(s)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {group.settings.map((setting) => (
              <div key={setting.key} className="grid gap-2 sm:grid-cols-[1fr_260px] sm:items-start">
                <div>
                  <Label className="text-xs">
                    {setting.label}
                    {setting.isDefault ? (
                      <Badge variant="muted" className="ml-1.5">
                        default
                      </Badge>
                    ) : null}
                  </Label>
                  <p className="text-2xs text-muted-foreground">{setting.description}</p>
                  <p className="font-mono text-2xs text-muted-foreground/70">{setting.key}</p>
                </div>
                <div>
                  {setting.dataType === 'boolean' ? (
                    <Select value={values[setting.key] ?? 'false'} onChange={(event) => update(setting.key, event.target.value)} disabled={!canEdit} className="h-8 text-xs">
                      <option value="true">Enabled</option>
                      <option value="false">Disabled</option>
                    </Select>
                  ) : setting.options ? (
                    <Select value={values[setting.key] ?? ''} onChange={(event) => update(setting.key, event.target.value)} disabled={!canEdit} className="h-8 text-xs">
                      {setting.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      value={values[setting.key] ?? ''}
                      onChange={(event) => update(setting.key, event.target.value)}
                      disabled={!canEdit}
                      inputMode={setting.dataType === 'number' ? 'numeric' : undefined}
                      className="h-8 text-xs"
                      placeholder={setting.defaultValue}
                    />
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}

      {canEdit ? (
        <div className="sticky bottom-4 flex items-center gap-3 rounded-md border bg-card p-2.5 shadow-sm">
          <span className="text-xs text-muted-foreground">{dirty.size} unsaved change(s)</span>
          {error ? <span className="text-xs text-destructive">{error}</span> : null}
          <Button className="ml-auto" size="sm" onClick={save} loading={saving} disabled={dirty.size === 0}>
            <Save className="size-4" /> Save settings
          </Button>
        </div>
      ) : null}
    </>
  );
}
