import { batch, signal, type Signal } from "underreact";
import { commit, mounts, rows, statuses, type Row, type Status } from "./store";

function NumberCell({ field, label }: { field: Signal<number>; label: string }) {
  const draft = signal<string | null>(null);
  let before = field.peek();
  return (
    <td>
      <input type="number" step="any" aria-label={label}
        value={() => draft.get() ?? String(field.get())}
        onFocus={() => { before = field.peek(); }}
        onInput={({ currentTarget: input }) => {
          draft.set(input.value);
          field.set(Number(input.value));
        }}
        onBlur={({ currentTarget: input }) => batch(() => {
          commit(field, input.validity.badInput ? before : Number(input.value), before);
          draft.set(null);
        })}
      />
    </td>
  );
}

function TableRow({ row }: { row: Row }) {
  mounts.update(n => n + 1);
  let composing = false;
  return (
    <tr>
      <td>{row.id}</td>
      <td>
        <input aria-label={`Title ${row.id}`} value={row.title}
          onCompositionStart={() => { composing = true; }}
          onCompositionEnd={() => { composing = false; }}
          onKeyDown={e => {
            if (e.key === "Enter" && !composing && !e.isComposing) e.currentTarget.blur();
          }}
          onBlur={e => commit(row.title, e.currentTarget.value)}
        />
      </td>
      <td>
        <select aria-label={`Status ${row.id}`} data-status={row.status} value={row.status}
          onChange={e => commit(row.status, e.currentTarget.value as Status)}>
          {statuses.map(status => <option>{status}</option>)}
        </select>
      </td>
      <NumberCell field={row.price} label={`Price ${row.id}`} />
      <NumberCell field={row.qty} label={`Qty ${row.id}`} />
      <td>{() => row.total.get().toFixed(2)}</td>
    </tr>
  );
}

export function TableView() {
  return (
    <div class="scroll">
      <table>
        <thead><tr><th>#</th><th>Title</th><th>Status</th><th>Price</th><th>Qty</th><th>ƒ Total</th></tr></thead>
        <tbody>{rows.map(row => <TableRow row={row} />)}</tbody>
      </table>
    </div>
  );
}
