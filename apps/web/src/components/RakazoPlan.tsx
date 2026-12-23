import type { currentEvidence } from "@t3tools/client-runtime/rakazo";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

type Plan = Extract<ReturnType<typeof currentEvidence>, { kind: "plan" }>["plan"];

/** A plan's steps, files and checks, with what the person can do about it as children. */
export function RakazoPlan({ plan, children }: { plan: Plan; children: ReactNode }) {
  const gt = useGT();
  return (
    <div className="space-y-4 wrap-anywhere text-sm">
      <h3 className="font-medium">{gt`Plan v${{ version: plan.version }}`}</h3>
      <p>{plan.summary}</p>
      <ol className="list-decimal space-y-2 pl-5 marker:text-muted-foreground">
        {plan.planSteps.map((step) => (
          <li key={step.id}>
            {step.title}
            {step.detail && step.detail !== step.title && (
              <p className="text-muted-foreground">{step.detail}</p>
            )}
          </li>
        ))}
      </ol>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t pt-3">
        {plan.writeScope.length > 0 && (
          <>
            <dt className="text-muted-foreground">
              <T>Files</T>
            </dt>
            <dd>
              {plan.writeScope.map((path) => (
                <code key={path} className="block">
                  {path}
                </code>
              ))}
            </dd>
          </>
        )}
        {plan.namedChecks.length > 0 && (
          <>
            <dt className="text-muted-foreground">
              <T>Checks</T>
            </dt>
            <dd>
              {plan.namedChecks.map((name) => (
                <code key={name} className="block">
                  {name}
                </code>
              ))}
            </dd>
          </>
        )}
      </dl>
      {children}
    </div>
  );
}
