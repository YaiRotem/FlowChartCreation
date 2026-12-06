/* =====================================================================
   LiveOT – text operations + the client state machine for editing together.
   Same rules as server.py: an operation is a list; positive int = keep n characters,
   negative int = delete n, string = insert. Lengths are JavaScript string lengths (UTF-16).
   Client states (classic OT, as in Google Wave / ot.js):
     synced → (local edit) → waiting for ack → (more local edits) → waiting + buffer
   Remote operations are transformed against what is still unacknowledged, so every editor
   converges on exactly the same text.
   ===================================================================== */
const LiveOT = (() => {
  const isR = c => typeof c === 'number' && c > 0,
    isD = c => typeof c === 'number' && c < 0,
    isI = c => typeof c === 'string';

  class Op {
    constructor(ops) {
      this.ops = [];
      if (ops)
        for (const c of ops) {
          if (isR(c)) this.retain(c);
          else if (isD(c)) this.delete(-c);
          else if (isI(c)) this.insert(c);
        }
    }
    retain(n) {
      if (n <= 0) return this;
      const o = this.ops,
        l = o[o.length - 1];
      if (isR(l)) o[o.length - 1] += n;
      else o.push(n);
      return this;
    }
    insert(s) {
      if (!s) return this;
      const o = this.ops,
        l = o[o.length - 1];
      if (isI(l)) o[o.length - 1] += s;
      else if (isD(l)) {
        if (isI(o[o.length - 2])) o[o.length - 2] += s;
        else {
          o.push(l);
          o[o.length - 2] = s;
        }
      } else o.push(s);
      return this;
    }
    delete(n) {
      if (n <= 0) return this;
      const o = this.ops,
        l = o[o.length - 1];
      if (isD(l)) o[o.length - 1] -= n;
      else o.push(-n);
      return this;
    }
    get baseLength() {
      return this.ops.reduce((a, c) => a + (isI(c) ? 0 : Math.abs(c)), 0);
    }
    get targetLength() {
      return this.ops.reduce((a, c) => a + (isI(c) ? c.length : isR(c) ? c : 0), 0);
    }
    isNoop() {
      return this.ops.length === 0 || (this.ops.length === 1 && isR(this.ops[0]));
    }
    apply(str) {
      if (str.length !== this.baseLength) throw new Error('operation does not match the text length');
      let out = '',
        i = 0;
      for (const c of this.ops) {
        if (isR(c)) {
          out += str.slice(i, i + c);
          i += c;
        } else if (isI(c)) out += c;
        else i -= c;
      }
      return out;
    }
    /** Where does position `pos` end up after this operation? (own = keep caret before inserts at the same place) */
    transformIndex(pos, own) {
      let i = 0,
        out = pos;
      for (const c of this.ops) {
        if (i > pos) break;
        if (isR(c)) i += c;
        else if (isI(c)) {
          if (i < pos || (i === pos && !own)) out += c.length;
        } else {
          const d = -c;
          out -= Math.min(d, pos - i);
          i += d;
        }
      }
      return Math.max(0, out);
    }
    /** this then b → one operation */
    compose(b) {
      const a = this;
      if (a.targetLength !== b.baseLength) throw new Error('compose: length mismatch');
      const res = new Op(),
        A = a.ops.slice(),
        B = b.ops.slice();
      let i = 0,
        j = 0,
        o1 = A[i++],
        o2 = B[j++];
      for (;;) {
        if (o1 === undefined && o2 === undefined) break;
        if (isD(o1)) {
          res.delete(-o1);
          o1 = A[i++];
          continue;
        }
        if (isI(o2)) {
          res.insert(o2);
          o2 = B[j++];
          continue;
        }
        if (o1 === undefined || o2 === undefined) throw new Error('compose: operations do not line up');
        if (isR(o1) && isR(o2)) {
          if (o1 > o2) {
            res.retain(o2);
            o1 -= o2;
            o2 = B[j++];
          } else if (o1 === o2) {
            res.retain(o1);
            o1 = A[i++];
            o2 = B[j++];
          } else {
            res.retain(o1);
            o2 -= o1;
            o1 = A[i++];
          }
        } else if (isI(o1) && isD(o2)) {
          if (o1.length > -o2) {
            o1 = o1.slice(-o2);
            o2 = B[j++];
          } else if (o1.length === -o2) {
            o1 = A[i++];
            o2 = B[j++];
          } else {
            o2 += o1.length;
            o1 = A[i++];
          }
        } else if (isI(o1) && isR(o2)) {
          if (o1.length > o2) {
            res.insert(o1.slice(0, o2));
            o1 = o1.slice(o2);
            o2 = B[j++];
          } else if (o1.length === o2) {
            res.insert(o1);
            o1 = A[i++];
            o2 = B[j++];
          } else {
            res.insert(o1);
            o2 -= o1.length;
            o1 = A[i++];
          }
        } else if (isR(o1) && isD(o2)) {
          if (o1 > -o2) {
            res.delete(-o2);
            o1 += o2;
            o2 = B[j++];
          } else if (o1 === -o2) {
            res.delete(-o2);
            o1 = A[i++];
            o2 = B[j++];
          } else {
            res.delete(o1);
            o2 += o1;
            o1 = A[i++];
          }
        } else throw new Error('compose: unexpected components');
      }
      return res;
    }
    static transform(a, b) {
      if (a.baseLength !== b.baseLength) throw new Error('transform: length mismatch');
      const ap = new Op(),
        bp = new Op(),
        A = a.ops,
        B = b.ops;
      let i = 0,
        j = 0,
        o1 = A[i++],
        o2 = B[j++];
      for (;;) {
        if (o1 === undefined && o2 === undefined) break;
        if (isI(o1)) {
          ap.insert(o1);
          bp.retain(o1.length);
          o1 = A[i++];
          continue;
        }
        if (isI(o2)) {
          ap.retain(o2.length);
          bp.insert(o2);
          o2 = B[j++];
          continue;
        }
        if (o1 === undefined || o2 === undefined) throw new Error('transform: operations do not line up');
        let m;
        if (isR(o1) && isR(o2)) {
          if (o1 > o2) {
            m = o2;
            o1 -= o2;
            o2 = B[j++];
          } else if (o1 === o2) {
            m = o2;
            o1 = A[i++];
            o2 = B[j++];
          } else {
            m = o1;
            o2 -= o1;
            o1 = A[i++];
          }
          ap.retain(m);
          bp.retain(m);
        } else if (isD(o1) && isD(o2)) {
          if (-o1 > -o2) {
            o1 -= o2;
            o2 = B[j++];
          } else if (o1 === o2) {
            o1 = A[i++];
            o2 = B[j++];
          } else {
            o2 -= o1;
            o1 = A[i++];
          }
        } else if (isD(o1) && isR(o2)) {
          if (-o1 > o2) {
            m = o2;
            o1 += o2;
            o2 = B[j++];
          } else if (-o1 === o2) {
            m = o2;
            o1 = A[i++];
            o2 = B[j++];
          } else {
            m = -o1;
            o2 += o1;
            o1 = A[i++];
          }
          ap.delete(m);
        } else {
          if (o1 > -o2) {
            m = -o2;
            o1 += o2;
            o2 = B[j++];
          } else if (o1 === -o2) {
            m = o1;
            o1 = A[i++];
            o2 = B[j++];
          } else {
            m = o1;
            o2 += o1;
            o1 = A[i++];
          }
          bp.delete(m);
        }
      }
      return [ap, bp];
    }
    /** Smallest operation that turns `a` into `b` (one changed region; `hint` = caret after the edit helps with repeated letters). */
    static fromDiff(a, b, hint) {
      if (a === b) return new Op().retain(a.length);
      let p = 0;
      const max = Math.min(a.length, b.length);
      while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
      let s = 0;
      while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
      // when typing a repeated letter the change is ambiguous – prefer the region that ends at the caret
      if (typeof hint === 'number' && b.length > a.length) {
        const ins = b.length - a.length;
        if (hint - ins >= 0 && hint - ins < p) {
          const shift = p - (hint - ins);
          if (shift <= s + p && a.slice(hint - ins, p) === b.slice(hint, p + ins)) {
            s += shift;
            p -= shift;
          }
        }
      }
      return new Op()
        .retain(p)
        .delete(a.length - p - s)
        .insert(b.slice(p, b.length - s))
        .retain(s);
    }
  }

  /** OT client. send(rev, op) must post the op; applyRemote(op) must apply it to the editor. */
  class Client {
    constructor(rev, { send, applyRemote }) {
      this.rev = rev;
      this.state = 'synced';
      this.out = null;
      this.buf = null;
      this.send = send;
      this.applyRemote = applyRemote;
    }
    local(op) {
      if (op.isNoop()) return;
      if (this.state === 'synced') {
        this.out = op;
        this.state = 'waiting';
        this.send(this.rev, op);
      } else if (this.state === 'waiting') {
        this.buf = op;
        this.state = 'buffer';
      } else this.buf = this.buf.compose(op);
    }
    /** One operation from the server's history, in order. mine = it was ours (= acknowledgement). */
    server(op, mine) {
      this.rev++;
      if (mine) {
        if (this.state === 'waiting') {
          this.out = null;
          this.state = 'synced';
        } else if (this.state === 'buffer') {
          this.out = this.buf;
          this.buf = null;
          this.state = 'waiting';
          this.send(this.rev, this.out);
        }
        return;
      }
      if (this.state === 'synced') {
        this.applyRemote(op);
        return;
      }
      const [o2, op2] = Op.transform(this.out, op);
      this.out = o2;
      if (this.state === 'waiting') {
        this.applyRemote(op2);
        return;
      }
      const [b2, op3] = Op.transform(this.buf, op2);
      this.buf = b2;
      this.applyRemote(op3);
    }
    /** The op that is in flight must be re-sent (e.g. after a network error) – same revision, same op. */
    resend() {
      if (this.state !== 'synced' && this.out) this.send(this.rev, this.out);
    }
    get pending() {
      return this.state !== 'synced';
    }
    /** Transform a caret position through everything not yet confirmed (for presence). */
  }
  return { Op, Client };
})();
if (typeof module !== 'undefined') module.exports = LiveOT;
