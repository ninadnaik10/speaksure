import React, { ReactNode } from "react";
import { Card } from "@heroui/react";

// Building blocks shared by every page so they keep one look.

export const PageContainer: React.FC<{
  children: ReactNode;
  className?: string;
}> = ({ children, className = "" }) => (
  <div className={`mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 ${className}`}>
    {children}
  </div>
);

export const PageHeader: React.FC<{
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}> = ({ title, description, actions }) => (
  <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div className="space-y-1">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        {title}
      </h1>
      {description && <p className="text-muted">{description}</p>}
    </div>
    {actions && <div className="flex gap-2">{actions}</div>}
  </div>
);

export const IconTile: React.FC<{
  children: ReactNode;
  size?: "md" | "lg";
}> = ({ children, size = "md" }) => (
  <span
    className={`flex shrink-0 items-center justify-center bg-accent-soft text-accent-soft-foreground ${
      size === "lg" ? "size-16 rounded-2xl" : "size-10 rounded-xl"
    }`}
  >
    {children}
  </span>
);

export const StatCard: React.FC<{
  icon?: ReactNode;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}> = ({ icon, label, value, hint, children }) => (
  <Card variant="secondary">
    <Card.Content className="gap-1">
      <div className="flex items-center gap-2 text-sm text-muted">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-3xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
      {children}
    </Card.Content>
  </Card>
);
