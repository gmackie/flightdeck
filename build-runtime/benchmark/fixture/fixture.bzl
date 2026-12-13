"""Small execution smoke fixture; this is not a representative monorepo."""

def _artifact_impl(ctx):
    ctx.actions.write(ctx.outputs.out, ctx.attr.value)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

fixture_artifact = rule(
    implementation = _artifact_impl,
    attrs = {"out": attr.output(mandatory = True), "value": attr.string(mandatory = True)},
)

def _test_impl(ctx):
    executable = ctx.actions.declare_file(ctx.label.name + ".sh")
    ctx.actions.write(
        executable,
        "#!/bin/sh\nset -eu\nIFS= read -r actual < \"${TEST_SRCDIR}/${TEST_WORKSPACE}/" + ctx.file.artifact.short_path + "\"\n[ \"$actual\" = \"flightdeck-bazel-fixture-v1\" ]\n",
        is_executable = True,
    )
    return [DefaultInfo(executable = executable, runfiles = ctx.runfiles(files = [ctx.file.artifact]))]

fixture_test = rule(
    implementation = _test_impl,
    test = True,
    attrs = {"artifact": attr.label(allow_single_file = True, mandatory = True)},
)
