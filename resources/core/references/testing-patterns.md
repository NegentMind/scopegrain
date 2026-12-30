# Regression and Boundary Cases

Useful cases exercise the original failure, empty/invalid inputs, duplicate
operations, stale revisions, links, partial writes and concurrent ownership
where relevant. Negative cases should assert no unauthorized side effects.
Use owned disposable fixtures and deterministic expectations.
Do not weaken product behavior to compensate for a broken test fixture.

Quick reference for common testing patterns across the stack. Examples use
TypeScript/Jest-style idioms; the patterns transfer to any test framework.

## Table of Contents

- [Test Structure (Arrange-Act-Assert)](#test-structure-arrange-act-assert)
- [Test Naming Conventions](#test-naming-conventions)
- [Common Assertions](#common-assertions)
- [Boundary Terms (-1/Exact/+1)](#boundary-terms--1exact1)
- [Derived State Assertions](#derived-state-assertions)
- [Time, Authoritative Clock and Late Delivery](#time-authoritative-clock-and-late-delivery)
- [Mocking Patterns](#mocking-patterns)
- [Component Testing](#component-testing)
- [API / Integration Testing](#api--integration-testing)
- [E2E Testing](#e2e-testing)
- [Test Anti-Patterns](#test-anti-patterns)

## Test Structure (Arrange-Act-Assert)

```typescript
it('describes expected behavior', () => {
  // Arrange: Set up test data and preconditions
  const input = { title: 'Test Task', priority: 'high' };

  // Act: Perform the action being tested
  const result = createTask(input);

  // Assert: Verify the outcome
  expect(result.title).toBe('Test Task');
  expect(result.priority).toBe('high');
  expect(result.status).toBe('pending');
});
```

## Test Naming Conventions

```typescript
// Pattern: [unit] [expected behavior] [condition]
describe('TaskService.createTask', () => {
  it('creates a task with default pending status', () => {});
  it('throws ValidationError when title is empty', () => {});
  it('trims whitespace from title', () => {});
  it('generates a unique ID for each task', () => {});
});
```

## Common Assertions

```typescript
// Equality
expect(result).toBe(expected);           // Strict equality (===)
expect(result).toEqual(expected);        // Deep equality (objects/arrays)
expect(result).toStrictEqual(expected);  // Deep equality + type matching

// Truthiness
expect(result).toBeTruthy();
expect(result).toBeFalsy();
expect(result).toBeNull();
expect(result).toBeDefined();
expect(result).toBeUndefined();

// Numbers
expect(result).toBeGreaterThan(5);
expect(result).toBeLessThanOrEqual(10);
expect(result).toBeCloseTo(0.3, 5);      // Floating point

// Strings
expect(result).toMatch(/pattern/);
expect(result).toContain('substring');

// Arrays / Objects
expect(array).toContain(item);
expect(array).toHaveLength(3);
expect(object).toHaveProperty('key', 'value');

// Errors
expect(() => fn()).toThrow();
expect(() => fn()).toThrow(ValidationError);
expect(() => fn()).toThrow('specific message');

// Async
await expect(asyncFn()).resolves.toBe(value);
await expect(asyncFn()).rejects.toThrow(Error);
```

## Boundary Terms (-1/Exact/+1)

When a requirement uses a boundary word ("up to", "at least", "at most", "minimum",
"maximum", "threshold", "before/after", "within"), test three points around the
edge: just below, exactly on it and just above. Fix the exact-edge decision in
prose first (is 50.00 included or not?). The example below is executable as a
plain function; the same shape transfers to Jest/Vitest.

```typescript
// Contract: free shipping for orders of 50.00 or more; below 50.00 pays 4.99.
const shippingFor = (total: number) => (total >= 50 ? 0 : 4.99);

it('charges shipping just below the threshold', () => {
  expect(shippingFor(49.99)).toBe(4.99);   // -1 cent (edge - epsilon)
});
it('treats the exact threshold as free shipping', () => {
  expect(shippingFor(50.0)).toBe(0);       // exact edge: the decision is written down
});
it('keeps free shipping just above the threshold', () => {
  expect(shippingFor(50.01)).toBe(0);      // +1 cent (edge + epsilon)
});
```

- The exact-edge case is not optional: it is where inclusive/exclusive bugs live.
  If the contract is ambiguous there, resolve it with the owner before writing the test.
- Cover the edge on every listed dimension: amount, count, time boundary,
  version comparison, string length, capacity limit (`max - 1`, `max`, `max + 1`).
- Avoid testing only a far-away value inside each side (e.g. 10 and 100): it
  proves the branch exists, not where it flips.

## Derived State Assertions

Any output derived from the primary effect — counters, totals, pending counts,
aggregates, summaries, badges, status columns, foreign-key collections — needs
its own assertion, separate from the assertion of the primary effect, and a
one-line prose note on why that derived value matters.

```typescript
it('creates the invoice and leaves derived totals consistent', () => {
  const created = createInvoice({ lines: [{ amount: 10 }, { amount: 5 }] });

  // Primary effect: the invoice exists with its own state.
  expect(created.id).toBeDefined();
  expect(created.status).toBe('open');

  // Derived state: an independent assertion, not implied by the line above.
  // Why: the dashboard and the reminder job read pendingCount/total, not the lines.
  expect(created.total).toBe(15);
  expect(created.lineCount).toBe(2);
  expect(listPendingInvoices()).toHaveLength(1);
});
```

- A derived counter that is only checked indirectly ("the list has one item")
  can drift while the primary effect still passes.
- Assert the derived value directly, and assert what it is derived from, so a
  failure says which side is wrong.
- For deletes, cancellations and state transitions, assert that the derived
  aggregate returns to its prior value (or to the expected new value).

## Time, Authoritative Clock and Late Delivery

For any requirement that depends on time, declare the authoritative clock first:
event time (when it happened at the source), server receipt time, or local
processing time. Then decide whether the exact instant is included, and test the
boundary with -1/+1 (above).

```typescript
// Contract: a message sent at 09:59 and received at 10:01 is late; the 10:00
// instant itself counts as on time.
const isLate = (sentAt: Date, receivedAt: Date, cutoff = new Date('2026-01-01T10:00:00Z')) =>
  receivedAt > cutoff;

it('is on time exactly at the cutoff and late one millisecond after', () => {
  const cutoff = new Date('2026-01-01T10:00:00Z');
  expect(isLate(new Date('2026-01-01T09:59:00Z'), cutoff)).toBe(false);
  expect(isLate(new Date('2026-01-01T09:59:00Z'), new Date(cutoff.getTime() + 1))).toBe(true);
});
```

Always cover the recovery cases, not only the single happy message:

- **Late delivery**: sent 09:59, received 10:01 — which clock decides, and is the
  late item still accepted, flagged or rejected?
- **Duplicates**: the same event delivered twice must not double-count; assert
  the derived counter from above.
- **Reordering**: events that arrive out of order converge to the same state as
  in-order delivery.
- **Burst after reconnect**: 40 messages queued while offline drain without
  loss or duplication, and the aggregate equals 40.

Scopegrain surfaces that carry a clock and must follow this rule when tested:
exception `until` dates, verification run records (`verifyRun` timestamps),
session/budget windows and journal recovery ordering.

## Mocking Patterns

### Mock Functions

```typescript
const mockFn = jest.fn();
mockFn.mockReturnValue(42);
mockFn.mockResolvedValue({ data: 'test' });
mockFn.mockImplementation((x) => x * 2);

expect(mockFn).toHaveBeenCalled();
expect(mockFn).toHaveBeenCalledWith('arg1', 'arg2');
expect(mockFn).toHaveBeenCalledTimes(3);
```

### Mock Modules

```typescript
// Mock an entire module
jest.mock('./database', () => ({
  query: jest.fn().mockResolvedValue([{ id: 1, title: 'Test' }]),
}));

// Mock specific exports
jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  generateId: jest.fn().mockReturnValue('test-id'),
}));
```

### Mock at Boundaries Only

```
Mock these:                    Don't mock these:
├── Database calls             ├── Internal utility functions
├── HTTP requests              ├── Business logic
├── File system operations     ├── Data transformations
├── External API calls         ├── Validation functions
└── Time/Date (when needed)    └── Pure functions
```

## Component Testing

```tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

describe('TaskForm', () => {
  it('submits the form with entered data', async () => {
    const onSubmit = jest.fn();
    render(<TaskForm onSubmit={onSubmit} />);

    // Find elements by accessible role/label (not test IDs)
    await screen.findByRole('textbox', { name: /title/i });
    fireEvent.change(screen.getByRole('textbox', { name: /title/i }), {
      target: { value: 'New Task' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ title: 'New Task' });
    });
  });

  it('shows validation error for empty title', async () => {
    render(<TaskForm onSubmit={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    expect(await screen.findByText(/title is required/i)).toBeInTheDocument();
  });
});
```

## API / Integration Testing

```typescript
import request from 'supertest';
import { app } from '../src/app';

describe('POST /api/tasks', () => {
  it('creates a task and returns 201', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .send({ title: 'Test Task' })
      .set('Authorization', `Bearer ${testToken}`)
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      title: 'Test Task',
      status: 'pending',
    });
  });

  it('returns 422 for invalid input', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .send({ title: '' })
      .set('Authorization', `Bearer ${testToken}`)
      .expect(422);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 401 without authentication', async () => {
    await request(app)
      .post('/api/tasks')
      .send({ title: 'Test' })
      .expect(401);
  });
});
```

## E2E Testing

```typescript
import { test, expect } from '@playwright/test';

test('user can create and complete a task', async ({ page }) => {
  // Navigate and authenticate
  await page.goto('/');
  await page.getByRole('textbox', { name: /email/i }).fill('test@example.com');
  await page.getByLabel(/password/i).fill('testpass123');
  await page.getByRole('button', { name: /log in/i }).click();

  // Create a task
  await page.getByRole('button', { name: /new task/i }).click();
  await page.getByRole('textbox', { name: /title/i }).fill('Buy groceries');
  await page.getByRole('button', { name: /create/i }).click();

  // Verify task appears
  const task = page.getByRole('listitem', { name: /buy groceries/i });
  await expect(task).toBeVisible();

  // Complete the task
  await task.getByRole('checkbox', { name: /complete buy groceries/i }).check();
  await expect(task).toHaveCSS('text-decoration-line', 'line-through');
});
```

## Test Anti-Patterns

| Anti-Pattern | Problem | Better Approach |
|---|---|---|
| Testing implementation details | Breaks on refactor | Test inputs/outputs |
| Snapshot everything | No one reviews snapshot diffs | Assert specific values |
| Shared mutable state | Tests pollute each other | Setup/teardown per test |
| Testing third-party code | Wastes time, not your bug | Mock the boundary |
| Skipping tests to pass CI | Hides real bugs | Fix or delete the test |
| Using `test.skip` permanently | Dead code | Remove or fix it |
| Overly broad assertions | Doesn't catch regressions | Be specific |
| No async error handling | Swallowed errors, false passes | Always `await` async tests |

<!-- Cross-references: → see test-suite.md, definition-of-done.md, quality-floor.md -->
