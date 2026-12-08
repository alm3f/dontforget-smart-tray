#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p build
c++ -std=c++11 -Wall -Wextra -Werror -pedantic -fsanitize=address,undefined \
  -Itests/stubs -ITrayNode tests/readers_test.cpp TrayNode/Readers.cpp TrayNode/Core.cpp \
  -o build/readers_test
./build/readers_test
c++ -std=c++11 -Wall -Wextra -Werror -pedantic -fsanitize=address,undefined \
  -ITrayNode tests/core_test.cpp TrayNode/Core.cpp -o build/core_test
./build/core_test
python3 tests/gateway_contract_test.py
