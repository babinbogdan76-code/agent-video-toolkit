import type * as React from "react";

interface AuthScreenProps {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function AuthScreen({ title, description, children, footer }: AuthScreenProps) {
  return (
    <>
      <h1 className="text-2xl font-display text-balance">{title}</h1>
      {description && <p className="mt-1.5 text-pretty text-muted-foreground">{description}</p>}
      <div className="mt-6">{children}</div>
      {footer && (
        <p className="mt-8 text-sm text-muted-foreground [&_a]:font-medium [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4">
          {footer}
        </p>
      )}
    </>
  );
}
