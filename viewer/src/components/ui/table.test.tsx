import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';

// Smoke 434: every TableHead in the viewer sits in a TableHeader, so the
// shared primitive defaults scope="col" (explicit scope still wins).
// Screen-reader table navigation needs the header association spelled
// out instead of relying on th-in-thead inference.
describe('TableHead scope (434)', () => {
  it('defaults to scope="col" and honours an explicit scope', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Status</TableHead>
            <TableHead scope="row">Row header</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>open</TableCell>
            <TableCell>x</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByText('Status')).toHaveAttribute('scope', 'col');
    expect(screen.getByText('Row header')).toHaveAttribute('scope', 'row');
  });
});
