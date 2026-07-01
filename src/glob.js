// Minimal glob matcher: supports **, *, ? and literal segments.
// No dependencies. Patterns and paths use forward slashes, repo-relative.

function globToRegExp(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        // ** matches across path separators
        i++;
        if (pattern[i + 1] === '/') i++; // consume trailing slash so **/ matches zero dirs
        re += '.*';
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if ('.+^${}()|[]\\'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  return new RegExp('^' + re + '$');
}

// Returns true if `path` matches any of `patterns`. Empty patterns => match all.
export function matchAny(path, patterns) {
  if (!patterns || patterns.length === 0) return true;
  return patterns.some((p) => globToRegExp(p).test(path));
}
