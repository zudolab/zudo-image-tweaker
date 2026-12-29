"""Rebuild the bundled U²-NetP graph offline. See packages/zit/model/NOTICE."""

import pickle
import struct
import sys
from collections import OrderedDict
from hashlib import sha256
from io import BytesIO
from pathlib import Path

import numpy as np
import onnx as o
from onnx import helper as H

SOURCE = "e7567cde013fb64813973ce6e1ecc25a80c05c3ca7adbc5a54f3c3d90991b854"
EXPECTED = "4388c5f84eb792d74a77e715c111822b93edf1d5c75360b7ffa8fc09097c11a1"
checkpoint = Path(sys.argv[1]).read_bytes()
if sha256(checkpoint).hexdigest() != SOURCE:
    raise SystemExit("Expected the original U²-NetP checkpoint")


class ReadTensors(pickle.Unpickler):
    """Interpret only the pinned checkpoint's tensor metadata, without importing torch."""

    def find_class(self, mod, cl):
        return {
            ("collections", "OrderedDict"): OrderedDict,
            ("torch", "FloatStorage"): "float",
            ("torch._utils", "_rebuild_tensor_v2"): lambda ref, off, shape, *args: (
                ref,
                off,
                shape,
            ),
        }[mod, cl]

    def persistent_load(self, ref):
        assert ref[:2] == ("storage", "float")
        return ref[2]


with BytesIO(checkpoint) as f:
    _, _, _, data, ids = [ReadTensors(f).load() for _ in range(5)]
    arrays = {}
    for i in ids:
        n = struct.unpack("<Q", f.read(8))[0]
        arrays[i] = np.frombuffer(f.read(4 * n), dtype="<f4")
    assert not f.read()
W = {}
for k, (ref, off, shape) in data.items():
    assert off == 0
    W[k] = arrays[ref].reshape(shape)
nodes = []
init = []
for k, v in W.items():
    init.append(o.numpy_helper.from_array(v, k))


def emit(op, *args, **attrs):
    key = "x" + str(len(nodes))
    nodes.append(H.make_node(op, list(args), [key], **attrs))
    return key


def resize(x, s=2):
    key = "scale" + str(len(nodes))
    init.append(o.numpy_helper.from_array(np.array([1, 1, s, s], dtype="float32"), key))
    return emit(
        "Resize", x, "", key, mode="linear", coordinate_transformation_mode="half_pixel"
    )


def pool(x):
    return emit("MaxPool", x, kernel_shape=[2, 2], strides=[2, 2], ceil_mode=1)


def concat(a, b):
    return emit("Concat", a, b, axis=1)


def conv(x, k, d=1):
    p = d * (W[k + ".weight"].shape[2] // 2)
    return emit("Conv", x, k + ".weight", k + ".bias", pads=[p] * 4, dilations=[d] * 2)


def block(x, k, depth):
    """Residual U-block. The deepest two levels use dilation instead of pooling."""

    def relu(x, idx, d=1):
        prefix = k + ".rebnconv" + str(idx)
        a = conv(x, prefix + ".conv_s1", d)
        return emit(
            "Relu",
            emit(
                "BatchNormalization",
                a,
                *[
                    prefix + ".bn_s1." + i
                    for i in ["weight", "bias", "running_mean", "running_var"]
                ],
                epsilon=1e-5,
            ),
        )

    skip = relu(x, "in")
    x = skip
    enc = []
    flat = depth == 0
    count = 3 if flat else depth - 1
    for i in range(count):
        if i and not flat:
            x = pool(x)
        x = relu(x, i + 1, 2**i if flat else 1)
        enc.append(x)
    x = relu(x, count + 1, 8 if flat else 2)
    for i in reversed(range(count)):
        if i < count - 1 and not flat:
            x = resize(x)
        x = relu(concat(x, enc[i]), str(i + 1) + "d", 2**i if flat else 1)
    return emit("Add", x, skip)


# Encoder, mirrored decoder with skip connections, and fused saliency head.
X = "input"
levels = []
depths = [7, 6, 5, 4, 0, 0]
for idx, d in enumerate(depths):
    X = block(pool(X) if idx else X, "stage" + str(idx + 1), d)
    levels.append(X)
sides = []
for i in reversed(range(6)):
    if i != 5:
        X = block(concat(resize(X), levels[i]), "stage" + str(i + 1) + "d", depths[i])
    y = conv(X, "side" + str(i + 1))
    sides.insert(0, resize(y, 2**i) if i else y)
out = emit("Sigmoid", conv(emit("Concat", *sides, axis=1), "outconv"))
graph = H.make_graph(
    nodes,
    "saliency",
    [H.make_tensor_value_info("input", 1, [1, 3, 320, 320])],
    [H.make_tensor_value_info(out, 1, [1, 1, 320, 320])],
    init,
)
model = H.make_model(graph, opset_imports=[H.make_opsetid("", 17)], ir_version=9)
o.checker.check_model(model)
encoded = model.SerializeToString()
if sha256(encoded).hexdigest() != EXPECTED:
    raise SystemExit("ONNX checksum mismatch")
with open(sys.argv[2], "xb") as destination:
    destination.write(encoded)
print(EXPECTED, sys.argv[2])
