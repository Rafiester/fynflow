"use client";

import { useEffect, useState } from "react";
import { CircleHelp, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IconButton, Switch, TooltipProvider } from "@/components/ui/controls";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SectionMessage, Skeleton } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput, Textarea } from "@/components/ui/input";
import { DataTable, TableViewport } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function DesignSystemShowcase() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.toggle("dark", theme === "dark");
    return () => {
      root.classList.toggle("dark", wasDark);
    };
  }, [theme]);

  return (
    <TooltipProvider delayDuration={180}>
      <main className="min-h-dvh bg-background text-foreground" data-preview-theme={theme}>
        <div className="mx-auto max-w-6xl space-y-6 px-gutter py-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-title font-semibold tracking-tight">FynFlow Design System</h1>
            <NativeSelect
              aria-label="Showcase theme"
              value={theme}
              onChange={(event) => setTheme(event.target.value === "dark" ? "dark" : "light")}
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </NativeSelect>
          </header>

          <Card>
            <CardHeader><CardTitle>Actions and feedback</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button>Primary</Button>
                <Button variant="secondary">Secondary</Button>
                <Button variant="outline">Outline</Button>
                <Button variant="ghost">Subtle</Button>
                <Button loading>Saving…</Button>
                <Button disabled>Disabled</Button>
                <IconButton label="Action help"><CircleHelp className="size-4" aria-hidden="true" /></IconButton>
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="destructive-outline"><Trash2 className="size-4" aria-hidden="true" />Delete example</Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Delete example?</DialogTitle>
                      <DialogDescription>This confirmation is part of the component showcase.</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
                      <DialogClose asChild><Button variant="destructive">Delete example</Button></DialogClose>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
              <SectionMessage tone="warning">Some rows require review.</SectionMessage>
              <div className="flex flex-wrap gap-2">
                <Badge variant="success">Active</Badge>
                <Badge variant="warning">Pending</Badge>
                <Badge variant="error">Blocked</Badge>
                <Badge variant="info">Scheduled</Badge>
                <Badge variant="neutral">Archived</Badge>
                <Badge variant="discovery">Preview</Badge>
              </div>
            </CardContent>
          </Card>

          <Tabs defaultValue="forms">
            <TabsList aria-label="Component examples">
              <TabsTrigger value="forms">Forms</TabsTrigger>
              <TabsTrigger value="data">Data display</TabsTrigger>
            </TabsList>
            <TabsContent value="forms" className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1 text-body font-medium">
                Project name
                <Input name="project" placeholder="Example project…" />
              </label>
              <label className="grid gap-1 text-body font-medium">
                Start date
                <Input name="starts" type="date" />
              </label>
              <label className="grid gap-1 text-body font-medium">
                Notes
                <Textarea name="notes" />
              </label>
              <div className="space-y-3">
                <SearchInput aria-label="Search projects" placeholder="Search projects…" />
                <label className="flex min-h-target items-center gap-2"><input className="size-4" type="checkbox" />Selected</label>
                <div className="flex items-center gap-2"><Switch id="show-archived" /><label htmlFor="show-archived">Show archived projects</label></div>
              </div>
            </TabsContent>
            <TabsContent value="data" className="mt-4 space-y-4">
              <TableViewport label="Example table">
                <DataTable caption="Example workload">
                  <thead className="bg-table-header text-left text-text-secondary">
                    <tr className="h-row border-b">
                      <th scope="col" className="px-3 font-medium">Assignee</th>
                      <th scope="col" className="px-3 text-right font-medium">Tracked hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="h-row border-b hover:bg-table-row-hover">
                      <th scope="row" className="px-3 text-left font-normal"><span className="inline-flex items-center gap-2"><Avatar>AR</Avatar>Alex Rivera</span></th>
                      <td className="px-3 text-right">24</td>
                    </tr>
                  </tbody>
                </DataTable>
              </TableViewport>
              <Skeleton className="h-12" />
            </TabsContent>
          </Tabs>
        </div>
      </main>
    </TooltipProvider>
  );
}
