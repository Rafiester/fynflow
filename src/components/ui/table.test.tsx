import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DataTable, SortableTableHeader, TableViewport } from "./table";

it.each([undefined, "ascending", "descending"] as const)("keeps the table accessible when sort is %s", (direction) => {
  const html = renderToStaticMarkup(
    <TableViewport label="Results">
      <DataTable caption="Current projects">
        <thead>
          <tr>
            <SortableTableHeader direction={direction} onSort={() => {}}>Project</SortableTableHeader>
          </tr>
        </thead>
      </DataTable>
    </TableViewport>,
  );
  expect(html).toContain('role="region"');
  expect(html).toMatch(/tabindex="0"/i);
  expect(html).toContain("Current projects");
  expect(html).toContain('scope="col"');
  expect(html).toContain('type="button"');
  if (direction) expect(html).toContain('aria-sort="' + direction + '"');
  else expect(html).not.toContain("aria-sort");
});
