# Rubik's Cube solver (make.fun rubiks-cube-solver-01)

An original implementation of Herbert Kociemba's two-phase algorithm in plain
JavaScript (Node 22, no dependencies). Reads `/input/<id>/cube.txt`, writes
`/output/<id>/solution.txt`. Search is budgeted by node count (deterministic),
tries both the cube and its inverse, and keeps the shorter solution.
