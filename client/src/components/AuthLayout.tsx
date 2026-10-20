import React, { ReactNode } from "react";
import { Card } from "@heroui/react";
import { AudioLines } from "lucide-react";
import { IconTile } from "./shared";

// Centered card shell shared by the login and signup pages.
const AuthLayout: React.FC<{
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
}> = ({ title, description, children, footer }) => (
  <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-12">
    <Card className="w-full max-w-md gap-6 p-8">
      <Card.Header className="items-center gap-2 text-center">
        <IconTile size="lg">
          <AudioLines className="size-7" />
        </IconTile>
        <Card.Title className="mt-2 text-2xl font-semibold tracking-tight">
          {title}
        </Card.Title>
        <Card.Description>{description}</Card.Description>
      </Card.Header>
      <Card.Content>{children}</Card.Content>
      <Card.Footer className="justify-center text-sm text-muted">
        {footer}
      </Card.Footer>
    </Card>
  </div>
);

export default AuthLayout;
