# The npm package

These are the criteria for the package that `npm pack` and `npm publish`
make from `cli/`, so a developer can install proof-first with
`npm i -D proof-first` and run it from their project. Each `##` heading is
one criterion: its ID, then what must be true. Each test names the
criterion it proves, like `[PKG-1]`.

Words used below:

- **Checkout:** a git repository holding proof-first's `cli` folder.
- **Packing:** running `npm pack` (which `npm publish` also does) in the
  checkout's `cli` folder.
- **Installed package:** the packed package unpacked into a project's
  `node_modules/proof-first`, outside any checkout.

## PKG-1: The packed package can be published and runs where it's installed

Packing a checkout with no uncommitted changes makes a package that isn't
marked private and has a 0.x version. It holds the role skills, the same as
`cli/skills`. The installed package's `proof-first` command runs:
`proof-first --help` exits 0 and lists `init`.

## PKG-2: The installed package pins the commit it was packed from

Run from the installed package without `--ref`, `init` and `update` pin the
commit the checkout had checked out when it was packed, as CI-1 and UPD-1
describe. Run from the checkout itself, its own checked-out commit is pinned,
even when the checkout was packed at an earlier commit.

## PKG-3: Packing refuses a checkout with uncommitted changes

When any file in the checkout has changes git hasn't committed, changed or
new, packing fails, makes no package, and names the file. So the pinned
commit always holds the code the package ships.
