"use client";

import { useState } from "react";
import type { PUT } from "@/app/api/roles/[id]/route";
import { SwitchRow } from "@/components/form/fields";
import { SubmitBar } from "@/components/form/submit-bar";
import { Section, Stack } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { useUnsavedGuard } from "@/hooks/use-schema-form";
import {
  PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_REQUIRES,
  type PermissionKey,
  withRequiredPermissions,
} from "@/lib/permissions";

const NAMES = Object.fromEntries(PERMISSIONS.map((permission) => [permission.key, permission.name])) as Record<
  PermissionKey,
  string
>;

/** Дозволи ролі. Залежні вмикаються і вимикаються разом: продаж без перегляду товарів неможливий. */
export function RolePermissions({
  id,
  initial,
  editable,
}: {
  id: string;
  initial: PermissionKey[];
  editable: boolean;
}) {
  const [saved, setSaved] = useState(() => new Set(initial));
  const [current, setCurrent] = useState(saved);
  const dirty = saved.size !== current.size || [...current].some((key) => !saved.has(key));
  useUnsavedGuard(dirty);
  const action = useAction<typeof PUT>("PUT", `/api/roles/${id}`, {
    success: "Дозволи збережено",
    onSuccess: ({ permissions }) => {
      setSaved(new Set(permissions));
      setCurrent(new Set(permissions));
    },
  });

  const toggle = (key: PermissionKey, on: boolean): void => {
    if (on) setCurrent(new Set(withRequiredPermissions([...current, key])));
    else setCurrent(new Set([...current].filter((item) => item !== key && !PERMISSION_REQUIRES[item]?.includes(key))));
  };
  const needs = (key: PermissionKey): string | null => {
    const missing = (PERMISSION_REQUIRES[key] ?? []).filter((item) => !current.has(item));
    return missing.length > 0 && !current.has(key)
      ? `Разом увімкнеться: ${missing.map((item) => `«${NAMES[item]}»`).join(", ")}`
      : null;
  };

  return (
    <div className="lg:max-w-3xl">
      <Stack>
        {(Object.keys(PERMISSION_GROUPS) as (keyof typeof PERMISSION_GROUPS)[]).map((group) => (
          <Section key={group} title={PERMISSION_GROUPS[group]} flush>
            <div className="divide-y *:px-4">
              {PERMISSIONS.filter((permission) => permission.group === group).map((permission) => (
                <SwitchRow
                  key={permission.key}
                  label={permission.name}
                  hint={
                    <>
                      {permission.description}
                      {editable && needs(permission.key) && (
                        <span className="mt-0.5 block">{needs(permission.key)}</span>
                      )}
                    </>
                  }
                  checked={current.has(permission.key)}
                  onCheckedChange={(checked) => toggle(permission.key, checked)}
                  disabled={!editable}
                />
              ))}
            </div>
          </Section>
        ))}
      </Stack>
      {editable && (
        <SubmitBar>
          {dirty && (
            <Button variant="outline" disabled={action.pending} onClick={() => setCurrent(saved)}>
              Відмінити
            </Button>
          )}
          <Button
            pending={action.pending}
            disabled={!dirty}
            onClick={() => void action.run({ permissions: [...current] })}
          >
            Зберегти
          </Button>
        </SubmitBar>
      )}
    </div>
  );
}
